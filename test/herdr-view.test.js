import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { appendFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lockForReading, lockForReplacing } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { parseHerdrLayout, terminalFolder } from '../public/model/herdr.js';
import { answersSeen, groupLamp, paneLamp, withMark } from '../public/model/lamps.js';
import { createCodexThreads } from '../server/codex-live.js';
import { createSessionIndex } from '../server/sessions.js';
import { agyStartedId, createAgyProcesses } from '../server/agy-live.js';
import { openViewerState } from '../server/viewer-state.js';
import { placeOf } from '../test-support/session-place.js';
import { herdrViewOver } from '../test-support/agents.js';

const running = '7d4e1b20-2222-4333-8444-955566667777';

/**
 * @typedef {{ workspace_id: string, label: string, number?: number, agent_status?: string, active_tab_id?: string }} FakeWorkspace
 * @typedef {{ tab_id: string, workspace_id: string, number: number, label: string, agent_status: string }} FakeTab
 * @typedef {{ pane_id: string, workspace_id: string, cwd: string, tab_id?: string, terminal_id?: string, agent?: string | undefined, agent_status?: string, terminal_title_stripped?: string, state_change_seq?: number, pid?: number, shell_pid?: number, argv?: readonly string[] }} FakePane
 * @typedef {{ tab_id: string, workspace_id: string, panes: { pane_id: string, rect: { x: number, y: number, width: number, height: number } }[] }} FakeLayout
 */

/**
 * A fake herdr: workspaces (numbered in order unless told), tabs and panes; a pane's pid — and the command line, if
 * given — is what process-info tells about it, with its shell's pid if given: the same pid, the shell at its prompt. missing — herdr is not installed at all; fail — installed, but no server answers.
 * @param {{ workspaces?: readonly FakeWorkspace[], tabs?: readonly FakeTab[], panes?: readonly FakePane[], layouts?: readonly FakeLayout[], missing?: boolean, fail?: boolean }} [layout]
 */
function fakeHerdr({ workspaces = [], tabs = [], panes = [], layouts = [], missing = false, fail = false } = {}) {
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  return async (args) => {
    if (missing) return { ok: false, error: 'spawn herdr ENOENT', missing: true };
    if (fail) return { ok: false, error: 'no herdr server is running', missing: false };
    const [subject, command, , pane] = args;
    if (subject === 'api' && command === 'snapshot') {
      const shown = { workspaces: workspaces.map((workspace, at) => ({ number: at + 1, ...workspace })), tabs, panes: panes.map(({ pid, shell_pid, state_change_seq, argv, ...pane }) => pane), agents: panes.filter((pane) => pane.agent !== undefined).map(({ pid, shell_pid, argv, ...agent }) => agent), layouts };
      return { ok: true, json: { result: { type: 'session_snapshot', snapshot: shown } }, text: '' };
    }
    if (subject === 'pane' && command === 'get') return { ok: true, json: { result: { pane: panes.find((one) => one.pane_id === args[2]) } }, text: '' };
    if (subject === 'pane' && command === 'process-info') {
      const known = panes.find((one) => one.pane_id === pane);
      const told = known?.pid === undefined ? [] : [{ pid: known.pid, ...(known.argv === undefined ? {} : { argv: known.argv }) }];
      return { ok: true, json: { result: { process_info: { foreground_processes: told, ...(known?.shell_pid === undefined ? {} : { shell_pid: known.shell_pid }) } } }, text: '' };
    }
    return { ok: false, error: `the fake herdr does not know ${args.join(' ')}`, missing: false };
  };
}

/** herdr with trip_plans, where Claude runs the session in a pane opened in D:\trip_plans, and notebook. */
const tripPlans = {
  workspaces: [
    { workspace_id: 'w2', label: 'trip_plans' },
    { workspace_id: 'w3', label: 'notebook' },
  ],
  panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', cwd: 'D:\\trip_plans', agent: 'claude', pid: 101 }],
};
const runningRecord = { pid: 101, sessionId: running, kind: 'interactive', status: 'idle', updatedAt: 1 };
/**
 * What a viewer keeps in this folder. The workspaces have no icons, which would be picked at random, unless a test gives
 * them some.
 * @param {string} folder
 * @param {import('../server/viewer-state.js').ViewerState['workspaceIcons']} [workspaceIcons]
 */
const stateIn = (folder, workspaceIcons = { iconsOf: async () => new Map(), setIcon: async () => undefined }) => ({ ...openViewerState(folder), workspaceIcons });

/** @typedef {import('../test-support/agents.js').ToldOfTabs} ToldOfTabs */

/**
 * The sessions listed: Claude Code's, in D:/shop, but for what is told of each.
 * @param {readonly (Partial<import('../server/herdr-view.js').KnownSession> & { id: string })[]} known
 * @returns {import('../server/herdr-view.js').KnownSessions}
 */
const sessionsOf = (...known) => {
  /** @type {import('../server/herdr-view.js').KnownSession[]} */
  const sessions = known.map((one) => ({ agent: 'claude', title: undefined, cwd: 'D:/shop', kind: 'interactive', modifiedAt: 1, ...one }));
  return { list: async () => sessions, info: async (id) => sessions.find((one) => one.id === id) };
};

/**
 * A view of a herdr, as most tests need it: nothing runs in its panes but what they give, no session is listed, herdr is
 * asked at every look, and what the viewer keeps is in a new folder.
 * @param {Pick<ToldOfTabs, 'herdr'> & Partial<ToldOfTabs> & { records?: readonly unknown[], dir?: string }} varied
 *   records: what Claude Code tells of its sessions that run; dir: the folder with what the viewer keeps
 */
const viewOf = ({ records = [], dir = tempDir('ccw-herdr-view-'), ...parts }) =>
  herdrViewOver({ readRecords: async () => records, sessions: sessionsOf(), state: stateIn(dir), trust: { looks: 3, stepMs: 1 }, ...parts });

test('layout_Should_SkipSessionTitlesWhenOnlyTerminalTitlesAreUsed', async () => {
  const view = viewOf({ herdr: fakeHerdr(tripPlans), records: [runningRecord] });
  let reads = 0;
  await view.layout(async () => {
    reads++;
    return [];
  });
  assert.equal(reads, 0);
});

test('workspaces keep the same response when only session activity changes their order', async () => {
  const view = viewOf({ herdr: fakeHerdr(tripPlans), records: [runningRecord] });
  const first = { id: running, cwd: undefined };
  const second = { id: 'later', cwd: 'D:/trip_plans' };
  const before = await view.workspacesOf([first, second]);
  const reordered = await view.workspacesOf([second, first]);
  assert.equal(reordered, before);
  assert.deepEqual((await view.workspacesOf([second])).sessions, { later: 'trip_plans' });
  assert.deepEqual((await view.workspacesOf([first])).sessions, { [running]: 'trip_plans' });
});

test('a desk lookup for one session cannot change the tag of the whole workspace list', async () => {
  const view = viewOf({ herdr: fakeHerdr(tripPlans), records: [runningRecord] });
  const first = { id: running, cwd: undefined };
  const second = { id: 'later', cwd: 'D:/trip_plans' };
  const before = await view.workspacesOf([first, second]);
  await view.workspacesOf([first]);
  const after = await view.workspacesOf([second, first]);
  assert.equal(JSON.stringify(after), JSON.stringify(before));
});

test('workspaces_Should_PutRunningSessionIntoWorkspaceOfItsPane', async () => {
  const workspaces = viewOf({ herdr: fakeHerdr(tripPlans), records: [runningRecord] });

  assert.deepEqual(await workspaces.workspacesOf([{ id: running, cwd: 'D:\\elsewhere' }]), { herdr: true, sessions: { [running]: 'trip_plans' }, icons: {} });
});

// Once seen running, a session stays in its workspace after it ends — the pane closed, the viewer restarted
test('workspaces_Should_KeepWorkspaceOfSessionSeenRunning_AfterItEnds', async () => {
  const dir = tempDir('ccw-workspaces-');
  await viewOf({ herdr: fakeHerdr(tripPlans), records: [runningRecord], dir }).workspacesOf([{ id: running, cwd: 'D:\\elsewhere' }]);

  const afterRestart = viewOf({ herdr: fakeHerdr({ workspaces: tripPlans.workspaces }), dir });

  assert.deepEqual(await afterRestart.workspacesOf([{ id: running, cwd: 'D:\\elsewhere' }]), { herdr: true, sessions: { [running]: 'trip_plans' }, icons: {} });
});

// A session never seen running belongs to the workspace whose panes are open in its folder — when there is just one
test('workspaces_Should_PutOldSessionIntoTheOnlyWorkspaceWithPaneInItsFolder', async () => {
  const herdr = fakeHerdr({
    workspaces: [
      { workspace_id: 'w2', label: 'trip_plans' },
      { workspace_id: 'w3', label: 'notebook' },
      { workspace_id: 'w4', label: 'web' },
    ],
    panes: [
      { pane_id: 'w2:p1', workspace_id: 'w2', cwd: 'D:\\trip_plans', agent: 'claude', pid: 101 },
      { pane_id: 'w2:p2', workspace_id: 'w2', cwd: 'D:\\dev' },
      { pane_id: 'w3:p1', workspace_id: 'w3', cwd: 'D:\\notebook' },
      { pane_id: 'w4:p1', workspace_id: 'w4', cwd: 'D:\\dev' },
    ],
  });
  const workspaces = viewOf({ herdr, records: [runningRecord] });

  const found = await workspaces.workspacesOf([
    { id: running, cwd: 'D:\\notebook' },
    { id: 'old', cwd: 'd:\\Notebook\\' },
    { id: 'shared', cwd: 'D:\\dev' },
    { id: 'nowhere', cwd: undefined },
  ]);

  assert.deepEqual(found, { herdr: true, sessions: { [running]: 'trip_plans', old: 'notebook' }, icons: {} });
});

// Without herdr the page shows no workspaces at all
test('workspaces_Should_TellThereIsNoHerdr_When_ItIsNotInstalledOrDoesNotAnswer', async () => {
  const sessions = [{ id: running, cwd: 'D:\\trip_plans' }];

  const replies = await Promise.all(
    [fakeHerdr({ ...tripPlans, missing: true }), fakeHerdr({ ...tripPlans, fail: true })].map((herdr) => viewOf({ herdr, records: [runningRecord] }).workspacesOf(sessions)),
  );

  assert.deepEqual(replies, [
    { herdr: false, sessions: {}, icons: {} },
    { herdr: false, sessions: {}, icons: {} },
  ]);
});

// The page asks every few seconds, and every herdr call starts a process
test('workspaces_Should_AskHerdrAtMostOncePerRefreshPeriod', async () => {
  /** @type {string[]} */
  const asked = [];
  const herdr = fakeHerdr(tripPlans);
  /** @param {readonly string[]} args */
  const counting = (args) => {
    asked.push(args.slice(0, 2).join(' '));
    return herdr(args);
  };
  const workspaces = viewOf({ herdr: counting, records: [runningRecord], refreshMs: 60_000 });

  await Promise.all([workspaces.workspacesOf([]), workspaces.workspacesOf([])]);
  await workspaces.workspacesOf([{ id: running, cwd: undefined }]);

  assert.equal(asked.filter((call) => call === 'api snapshot').length, 1);
});

// The computer sets its clock right by the network now and then, and another system on it may keep it in its own way.
test('The page shows what herdr shows now, though the clock was set back since the last look', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 9, 12, 10) });
  const tab = { tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'search', agent_status: 'idle' };
  const view = viewOf({ herdr: fakeHerdr({ workspaces: tripPlans.workspaces, tabs: [tab] }) });
  await view.layout();

  t.mock.timers.setTime(Date.UTC(2026, 9, 12, 9));
  tab.label = 'filters';

  assert.deepEqual((await view.layout()).workspaces[0]?.tabs.map(({ label }) => label), ['filters']);
});

// The sidebar and the session header show herdr as it is: workspaces in herdr's order, the tabs as herdr lists them — a
// tab moved keeps the number it was opened with — each tab's folder, its first pane's, the panes in each tab, and which
// session runs in a pane with Claude Code
test('herdrView_Should_LayOutWorkspacesTabsAndPanes_WithSessionOfClaudePane', async () => {
  const herdr = fakeHerdr({
    workspaces: [
      { workspace_id: 'w3', label: 'notebook', number: 2, agent_status: 'idle', active_tab_id: 'w3:t1' },
      { workspace_id: 'w2', label: 'trip_plans', number: 1, agent_status: 'working', active_tab_id: 'w2:t3' },
    ],
    tabs: [
      { tab_id: 'w2:t3', workspace_id: 'w2', number: 3, label: 'search', agent_status: 'working' },
      { tab_id: 'w3:t1', workspace_id: 'w3', number: 1, label: '1', agent_status: 'unknown' },
      { tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'hotels', agent_status: 'done' },
    ],
    panes: [
      { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/trip_plans', agent: 'claude', agent_status: 'done', terminal_title_stripped: 'Resume', state_change_seq: 50, pid: 101 },
      { pane_id: 'w2:p3', workspace_id: 'w2', tab_id: 'w2:t3', cwd: 'D:/trip_plans', agent: 'claude', agent_status: 'working', terminal_title_stripped: 'Search', state_change_seq: 80, pid: 303 },
      { pane_id: 'w3:p1', workspace_id: 'w3', tab_id: 'w3:t1', cwd: 'D:/notebook', agent_status: 'unknown', terminal_title_stripped: 'nvim' },
    ],
    layouts: [
      { tab_id: 'w2:t1', workspace_id: 'w2', panes: [{ pane_id: 'w2:p1', rect: { x: 0, y: 0, width: 154, height: 44 } }] },
      { tab_id: 'w3:t1', workspace_id: 'w3', panes: [{ pane_id: 'w3:p1', rect: { x: 0, y: 0, width: 100, height: 30 } }] },
    ],
  });
  const view = viewOf({ herdr, records: [runningRecord] });

  assert.deepEqual(await view.layout(), {
    herdr: true,
    workspaces: [
      {
        id: 'w2',
        number: 1,
        label: 'trip_plans',
        status: 'working',
        activeTab: 'w2:t3',
        tabs: [
          { id: 'w2:t3', number: 3, label: 'search', status: 'working', folder: 'D:/trip_plans', panes: [{ id: 'w2:p3', agent: 'claude', status: 'working', title: 'Search', session: undefined, size: undefined, activity: 80 }] },
          { id: 'w2:t1', number: 1, label: 'hotels', status: 'done', folder: 'D:/trip_plans', panes: [{ id: 'w2:p1', agent: 'claude', status: 'done', title: 'Resume', session: running, size: { cols: 154, rows: 44 }, activity: 50 }] },
        ],
      },
      {
        id: 'w3',
        number: 2,
        label: 'notebook',
        status: 'idle',
        activeTab: 'w3:t1',
        tabs: [{ id: 'w3:t1', number: 1, label: '1', status: 'unknown', folder: 'D:/notebook', panes: [{ id: 'w3:p1', agent: undefined, status: 'unknown', title: 'nvim', session: undefined, size: { cols: 100, rows: 30 }, activity: undefined }] }],
      },
    ],
  });
});

// A Claude Code process outside herdr — in an IDE, a plain terminal — is in no pane. herdr is asked about its panes'
// processes once for it, not on every look: each round is a request per pane, and herdr answers a terminal's keys
// after them
test('herdrView_Should_LookForPaneOfProcessOnce_WhenItRunsOutsideHerdr', async () => {
  /** @type {string[]} */
  const asked = [];
  const herdr = fakeHerdr(tripPlans);
  /** @param {readonly string[]} args */
  const counting = (args) => {
    asked.push(args.slice(0, 2).join(' '));
    return herdr(args);
  };
  const outside = { pid: 777, sessionId: '0b1c2d3e-4444-4555-8666-977788899900', kind: 'interactive', status: 'idle', updatedAt: 2 };
  const view = viewOf({ herdr: counting, records: [runningRecord, outside] });

  await view.workspacesOf([]);
  await view.workspacesOf([]);
  await view.workspacesOf([]);

  assert.equal(asked.filter((call) => call === 'pane process-info').length, 1);
});

// A tab duplicated from the page goes on from its session as a fork — Claude Code started `--resume <id> --fork-session`
// — whose transcript Claude Code writes only with the first new message; until then its conversation is the session's
// it was forked from. The view tells which, for a session running in a pane; a session started anew forks from none
test('herdrView_Should_TellSessionPaneForkedFrom', async () => {
  const forked = '7d4e1b20-aaaa-4bbb-8ccc-000000000002';
  const fork = { pane_id: 'w2:p2', workspace_id: 'w2', cwd: 'D:\\trip_plans', agent: 'claude', pid: 102, argv: ['claude.exe', '--resume', running, '--fork-session'] };
  const herdr = fakeHerdr({ ...tripPlans, panes: [...tripPlans.panes, fork] });
  const forkRecord = { pid: 102, sessionId: forked, kind: 'interactive', status: 'idle', updatedAt: 2 };
  const view = viewOf({ herdr, records: [runningRecord, forkRecord] });

  await view.workspacesOf([]);

  assert.deepEqual([await view.forkedFrom(forked), await view.forkedFrom(running)], [running, undefined]);
});

// herdr is looked at every few seconds. A workspace keeps one icon meanwhile.
test('herdr is shown though the files of the viewer cannot be read or written, and the log tells of each file once', async (t) => {
  const told = t.mock.method(console, 'error', () => undefined);
  /** @param {typeof lockForReading | typeof lockForReplacing} lock */
  const looksWith = async (lock) => {
    const folder = tempDir('ccw-locked-');
    const view = viewOf({ herdr: fakeHerdr(tripPlans), records: [runningRecord], state: openViewerState(folder) });
    told.mock.resetCalls();
    const letGo = lock(t, folder);
    const [first, second, third] = [await view.layout(), await view.layout(), await view.layout()];
    letGo();
    assert.deepEqual([second, third], [first, first]);
    const files = told.mock.calls.map((call) => /[\w-]+\.json/.exec(String(call.arguments[0]))?.[0]).sort();
    return { workspaces: first.workspaces.map(({ label, icon }) => [label, icon !== undefined]), files };
  };

  const workspaces = [['trip_plans', true], ['notebook', true]];
  assert.deepEqual(await looksWith(lockForReading), { workspaces, files: ['hidden-panes.json', 'hidden-workspaces.json', 'recent-icons.json', 'unlit-tabs.json', 'workspace-groups.json', 'workspace-icons.json', 'workspaces.json'] });
  assert.deepEqual(await looksWith(lockForReplacing), { workspaces, files: ['workspace-icons.json', 'workspaces.json'] });
});

// Each workspace has its icon (workspace-icons.js), told its name and folder — its first tab's pane's: in herdr's layout,
// and in the session list by each session of it
test('herdrView_Should_GiveEachWorkspaceItsIcon_InTheLayoutAndBySessionsOfIt', async () => {
  /** @type {import('../server/workspace-icons.js').IconedWorkspace[][]} */
  const asked = [];
  const icons = {
    /** @param {readonly import('../server/workspace-icons.js').IconedWorkspace[]} workspaces */
    iconsOf: async (workspaces) => {
      asked.push([...workspaces]);
      return new Map(workspaces.map((workspace, at) => [workspace.id, at === 0 ? '🦊' : '🐙']));
    },
    setIcon: async () => undefined,
  };
  const folder = tempDir('ccw-workspaces-');
  const view = viewOf({ herdr: fakeHerdr(tripPlans), records: [runningRecord], state: stateIn(folder, icons) });

  const layout = await view.layout();
  const listed = await view.workspacesOf([{ id: running, cwd: 'D:\\elsewhere' }]);

  assert.deepEqual(
    { told: asked[0], layout: layout.workspaces.map((workspace) => [workspace.label, workspace.icon]), listed: listed.icons },
    {
      told: [
        { id: 'w2', label: 'trip_plans', folder: 'D:\\trip_plans' },
        { id: 'w3', label: 'notebook', folder: undefined },
      ],
      layout: [['trip_plans', '🦊'], ['notebook', '🐙']],
      listed: { [running]: '🦊' },
    },
  );
});

test('workspaces notice an icon change or removal with no change of session or label', async () => {
  const current = new Map([['w2', '🌳']]);
  const icons = { iconsOf: async () => current, setIcon: async () => undefined };
  const view = viewOf({ herdr: fakeHerdr(tripPlans), records: [runningRecord], state: stateIn(tempDir('ccw-workspaces-'), icons) });
  const sessions = [{ id: running, cwd: undefined }];
  const first = await view.workspacesOf(sessions);
  current.set('w2', '🌻');
  const changed = await view.workspacesOf(sessions);
  current.clear();
  const cleared = await view.workspacesOf(sessions);
  assert.deepEqual([first.icons, changed.icons, cleared.icons], [{ [running]: '🌳' }, { [running]: '🌻' }, {}]);
});

// A workspace's folder, which its icon is remembered for, is the one most of its panes are in — not its first tab's,
// opened elsewhere by the way; even, its first tab's
test('herdrView_Should_TellIconsTheFolderMostOfAWorkspacesPanesAreIn', async () => {
  /** @type {string[]} */
  const told = [];
  const icons = {
    /** @param {readonly import('../server/workspace-icons.js').IconedWorkspace[]} workspaces */
    iconsOf: async (workspaces) => {
      told.push(...workspaces.map((workspace) => `${workspace.label}: ${workspace.folder}`));
      return new Map();
    },
    setIcon: async () => undefined,
  };
  const herdr = fakeHerdr({
    workspaces: [
      { workspace_id: 'w1', label: 'webview' },
      { workspace_id: 'w2', label: 'even' },
    ],
    tabs: [
      { tab_id: 'w1:t1', workspace_id: 'w1', number: 1, label: '1', agent_status: 'idle' },
      { tab_id: 'w1:t4', workspace_id: 'w1', number: 4, label: '4', agent_status: 'idle' },
      { tab_id: 'w1:t6', workspace_id: 'w1', number: 6, label: '6', agent_status: 'idle' },
      { tab_id: 'w2:t2', workspace_id: 'w2', number: 2, label: '2', agent_status: 'idle' },
      { tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: '1', agent_status: 'idle' },
    ],
    panes: [
      { pane_id: 'w1:p1', workspace_id: 'w1', tab_id: 'w1:t1', cwd: 'D:\\dev\\shop' },
      { pane_id: 'w1:p4', workspace_id: 'w1', tab_id: 'w1:t4', cwd: 'D:\\dev\\webview' },
      { pane_id: 'w1:p6', workspace_id: 'w1', tab_id: 'w1:t6', cwd: 'd:/dev/webview/' },
      { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t2', cwd: 'D:\\dev\\b' },
      { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:\\dev\\a' },
    ],
  });
  const folder = tempDir('ccw-workspaces-');
  const view = viewOf({ herdr, state: stateIn(folder, icons) });

  await view.layout();

  assert.deepEqual(told, ['webview: D:\\dev\\webview', 'even: D:\\dev\\a']);
});

// An icon picked by hand for a workspace — one its name cannot hold — is kept for the workspace's folder; for no
// workspace herdr has, nothing is kept
test('setWorkspaceIcon_Should_KeepIconForWorkspacesFolder', async () => {
  /** @type {string[]} */
  const kept = [];
  const icons = { iconsOf: async () => new Map(), setIcon: async (/** @type {string} */ folder, /** @type {string | undefined} */ icon) => void kept.push(`${folder}: ${icon}`) };
  const folder = tempDir('ccw-workspaces-');
  const view = viewOf({ herdr: fakeHerdr(tripPlans), state: stateIn(folder, icons) });

  const outcomes = [await view.carryOut('setWorkspaceIcon', { workspace: 'w2', icon: 'lucide:wallet@green' }), await view.carryOut('setWorkspaceIcon', { workspace: 'w2', icon: null }), await view.carryOut('setWorkspaceIcon', { workspace: 'w9', icon: 'lucide:wallet' })];

  assert.deepEqual({ outcomes, kept }, { outcomes: [{ ok: true }, { ok: true }, { ok: false, error: 'failed' }], kept: ['D:\\trip_plans: lucide:wallet@green', 'D:\\trip_plans: undefined'] });
});

// A Claude Code process looked for before herdr tells its pane for Claude's is found once herdr does: it is not taken
// for one outside herdr for good
test('workspaces_Should_FindPaneOfSession_When_HerdrTellsItsAgentAfterTheFirstLook', async () => {
  /** @type {FakePane} */
  const pane = { pane_id: 'w2:p1', workspace_id: 'w2', cwd: 'D:\\trip_plans', pid: 101 };
  const view = viewOf({ herdr: fakeHerdr({ workspaces: tripPlans.workspaces, panes: [pane] }), records: [runningRecord] });
  const sessions = [{ id: running, cwd: 'D:\\elsewhere' }];

  const before = await view.workspacesOf(sessions);
  pane.agent = 'claude';
  const after = await view.workspacesOf(sessions);

  assert.deepEqual([before, after], [{ herdr: true, sessions: {}, icons: {} }, { herdr: true, sessions: { [running]: 'trip_plans' }, icons: {} }]);
});

// A process's number goes to another once it is gone: a new Claude under an old one's number is looked for anew, its
// session put into its own pane's workspace
test('workspaces_Should_FindPaneAnew_When_ProcessNumberIsTakenByAnotherClaude', async () => {
  /** @type {FakePane} */
  const jobs = { pane_id: 'w2:p1', workspace_id: 'w2', cwd: 'D:\\trip_plans', agent: 'claude', pid: 101 };
  /** @type {FakePane} */
  const notebook = { pane_id: 'w3:p1', workspace_id: 'w3', cwd: 'D:\\notebook', agent: 'claude', pid: 555 };
  const panes = [notebook, jobs];
  const records = [{ ...runningRecord, startedAt: 1000 }];
  const view = viewOf({ herdr: fakeHerdr({ workspaces: tripPlans.workspaces, panes }), records });
  const later = '9b1c2d30-1111-4222-8333-944455556666';

  await view.workspacesOf([]);
  panes.splice(0, 2, { ...notebook, pid: 101 }, { ...jobs, pid: 202 });
  records.splice(0, 1, { ...runningRecord, sessionId: later, startedAt: 2000 });

  assert.deepEqual(await view.workspacesOf([{ id: later, cwd: 'D:\\elsewhere' }]), { herdr: true, sessions: { [later]: 'notebook' }, icons: {} });
});

/**
 * herdr with one workspace, web, and its tabs, the first one's pane in D:/shop; renaming, closing and opening a tab
 * change them, a new tab's pane shows its shell's prompt unless told what it shows; the changes and what is typed are
 * recorded.
 * @param {{ fails?: boolean, screens?: readonly string[], opened?: readonly FakeTab[], panes?: readonly FakePane[] }} [options] -
 *   fails: herdr refuses to rename, close or open; screens: what a pane shows, one per look, the last staying; opened,
 *   panes: the tabs and panes herdr has to start with, unless the usual two tabs with a shell in the first
 */
function tabsHerdr({
  fails = false,
  screens = ['PS D:\\shop> '],
  opened = [
    { tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: '1', agent_status: 'idle' },
    { tab_id: 'w2:t2', workspace_id: 'w2', number: 2, label: 'tests', agent_status: 'idle' },
  ],
  panes = [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop' }],
} = {}) {
  /** @type {readonly FakeTab[]} */
  let tabs = opened;
  /** @type {string[]} */
  const changes = [];
  let reads = 0;
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [subject, command, tab, label] = args;
    if (subject === 'pane' && command === 'read') return { ok: true, json: undefined, text: screens[Math.min(reads++, screens.length - 1)] ?? '' };
    if (subject === 'pane' && (command === 'send-text' || command === 'send-keys')) {
      changes.push(args.join(' '));
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    }
    if (subject === 'workspace' && (command === 'rename' || command === 'close' || command === 'move')) {
      changes.push(args.join(' '));
      return fails ? { ok: false, error: 'workspace_not_found', missing: false } : { ok: true, json: { result: { type: 'ok' } }, text: '' };
    }
    if (subject === 'workspace' && command === 'create') {
      changes.push(args.join(' '));
      if (fails) return { ok: false, error: 'invalid_params', missing: false };
      return { ok: true, json: { result: { type: 'workspace_created', workspace: { workspace_id: 'w5' }, tab: { tab_id: 'w5:t1' }, root_pane: { pane_id: 'w5:p1' } } }, text: '' };
    }
    if (subject !== 'tab') return fakeHerdr({ workspaces: [{ workspace_id: 'w2', label: 'web' }], tabs, panes })(args);
    changes.push(args.join(' '));
    if (fails) return { ok: false, error: 'tab_not_found', missing: false };
    if (command === 'create') {
      const number = tabs.length + 1;
      tabs = [...tabs, { tab_id: `w2:t${number}`, workspace_id: 'w2', number, label: String(number), agent_status: 'unknown' }];
      return { ok: true, json: { result: { type: 'tab_created', tab: { tab_id: `w2:t${number}` }, root_pane: { pane_id: `w2:p${number}` } } }, text: '' };
    }
    if (command === 'move') {
      // as herdr moves one: to the place between the tabs as they stand — each keeps its number, given as it was opened
      const from = tabs.findIndex((known) => known.tab_id === tab);
      const moved = tabs[from];
      const place = Number(label);
      const rest = tabs.filter((known) => known.tab_id !== tab);
      const order = moved === undefined ? tabs : [...rest.slice(0, from < place ? place - 1 : place), moved, ...rest.slice(from < place ? place - 1 : place)];
      tabs = order;
      return { ok: true, json: { result: { type: 'tab_list' } }, text: '' };
    }
    tabs = command === 'close' ? tabs.filter((known) => known.tab_id !== tab) : tabs.map((known) => (known.tab_id === tab && label !== undefined ? { ...known, label } : known));
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return { run, changes };
}

/**
 * @param {ReturnType<typeof tabsHerdr>} herdr — asked at most once a minute
 * @param {string} [claudeCommand] - what starts Claude Code in a new tab
 */
async function tabsView(herdr, claudeCommand = 'claude') {
  return viewOf({ herdr: herdr.run, refreshMs: 60_000, claudeCommand, codexCommand: 'codex-yolo' });
}

// A session restarted where it runs: its Claude Code ended, then started again in its tab resuming it, the variables
// asked for set ahead of it as the computer's shell sets them — PowerShell's on Windows, a POSIX shell's elsewhere — the
// page told them. A session running nowhere in herdr is not restarted; one whose Claude Code did not end gets nothing
// typed over it
test('restart_Should_EndClaudeInItsTab_AndResumeSessionThere_WithVariablesSet', async () => {
  const herdr = tabsHerdr({ panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101 }] });
  /** @type {number[]} */
  const ended = [];
  const env = [
    { name: 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP', value: '1' },
    { name: 'SHOP_ENV', value: 'staging' },
  ];
  /** @param {'powershell' | 'posix'} shell @param {boolean} ends */
  const viewer = (shell, ends) =>
    viewOf({ herdr: herdr.run, records: [runningRecord], claudeCommand: 'my-claude', restart: { env, shell, endProcess: async (pid) => (ended.push(pid), ends) } });

  const told = (await viewer('posix', true).layout()).restartEnv;
  const outcomes = [
    await viewer('powershell', true).carryOut('restartSession', { session: running, variables: 'given', launcher: 'as-it-ran' }),
    await viewer('posix', true).carryOut('restartSession', { session: running, variables: 'given', launcher: 'as-it-ran' }),
    await viewer('posix', true).carryOut('restartSession', { session: '9a1c2a10-1111-4222-8333-000000000099', variables: 'given', launcher: 'as-it-ran' }),
    await viewer('posix', false).carryOut('restartSession', { session: running, variables: 'given', launcher: 'as-it-ran' }),
  ];

  assert.deepEqual(
    { told, outcomes, ended, typed: herdr.changes.filter((change) => change.startsWith('pane send-text')) },
    {
      told: ['CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1', 'SHOP_ENV=staging'],
      outcomes: [{ ok: true }, { ok: true }, { ok: false, error: 'failed' }, { ok: false, error: 'failed' }],
      ended: [101, 101, 101],
      typed: [
        `pane send-text w2:p1 $env:CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP='1'; $env:SHOP_ENV='staging'; my-claude --resume ${running}`,
        `pane send-text w2:p1 CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1 SHOP_ENV=staging my-claude --resume ${running}`,
      ],
    },
  );
});

test('createTab_Should_StartClaudeGptSeparatelyFromOrdinaryClaude', async () => {
  const herdr = tabsHerdr();
  const view = viewOf({ herdr: herdr.run, claudeCommand: 'claude-normal', claudeGptCommand: 'claude-via-gpt' });

  const outcomes = [await view.carryOut('createTab', { tab: 'w2:t1', start: 'claude-gpt' }), await view.carryOut('createTab', { tab: 'w2:t1', start: 'claude' })];

  assert.deepEqual({ outcomes, commands: herdr.changes.filter((change) => change.startsWith('pane send-text')) }, {
    outcomes: [{ ok: true, target: '#/pane/w2:p3' }, { ok: true, target: '#/pane/w2:p4' }],
    commands: ['pane send-text w2:p3 claude-via-gpt', 'pane send-text w2:p4 claude-normal'],
  });
  assert.equal((await view.layout()).claudeGpt, true);
});

/** A session of each agent, closed. */
const closedOnes = {
  claude: '1b6f0f7e-1111-4222-8333-444455556666',
  codex: '2b6f0f7e-1111-4222-8333-444455556666',
  agy: '3b6f0f7e-1111-4222-8333-444455556666',
};

/**
 * A view of herdr's tabs where a model is chosen for each agent to start with, and an effort for Claude Code and Codex: agy's
 * model has its effort in its id.
 * @param {Partial<ToldOfTabs>} [varied]
 */
async function startingWithChoices(varied = {}) {
  const herdr = tabsHerdr();
  const state = stateIn(tempDir('ccw-start-choices-'));
  await state.startChoices.set('claude', { model: 'haiku', effort: 'max' });
  await state.startChoices.set('codex', { model: 'gpt-test', effort: 'high' });
  await state.startChoices.set('agy', { model: 'gemini-test-low' });
  const sessions = sessionsOf({ id: closedOnes.claude }, { id: closedOnes.codex, agent: 'codex' }, { id: closedOnes.agy, agent: 'agy' });
  const view = viewOf({ herdr: herdr.run, state, sessions, claudeCommand: 'claude', claudeGptCommand: 'claude-via-gpt', codexCommand: 'codex', agyCommand: 'agy --yolo', ...varied });
  /** What was typed into the shells, without the panes. */
  const typed = () => herdr.changes.flatMap((change) => /^pane send-text \S+ (.*)$/.exec(change)?.[1] ?? []);
  return { view, state, typed };
}

test('A new session of each agent starts with the model and the effort chosen for it, but not one of Claude Code through GPT', async () => {
  const { view, state, typed } = await startingWithChoices();
  for (const start of /** @type {const} */ (['claude', 'codex', 'agy', 'claude-gpt'])) await view.carryOut('createTab', { tab: 'w2:t1', start });
  // with no effort chosen, and with nothing chosen, the agent goes by its own settings
  await state.startChoices.set('claude', { model: 'opus' });
  await state.startChoices.set('codex', undefined);
  for (const start of /** @type {const} */ (['claude', 'codex'])) await view.carryOut('createTab', { tab: 'w2:t1', start });

  assert.deepEqual(typed(), [
    'claude --model haiku --effort max',
    'codex -m gpt-test -c model_reasoning_effort=high',
    'agy --yolo --model gemini-test-low',
    'claude-via-gpt',
    'claude --model opus',
    'codex',
  ]);
});

// one gone on with has its own model, which its agent keeps
test('A session gone on with is not given the model chosen for new ones, unless nothing was said in it yet', async () => {
  const { view, typed } = await startingWithChoices();
  for (const session of Object.values(closedOnes)) await view.carryOut('reopenSession', { session });
  const unsaid = await startingWithChoices({ hasTranscript: async () => false });
  await unsaid.view.carryOut('reopenSession', { session: closedOnes.claude });

  assert.deepEqual([typed(), unsaid.typed()], [
    [`claude --resume ${closedOnes.claude}`, `codex resume ${closedOnes.codex}`, `agy --yolo --conversation ${closedOnes.agy}`],
    ['claude --model haiku --effort max'],
  ]);
});

// Claude Code takes up the model of a session it resumes, but not the effort, which would be that of its settings again
test('A session of Claude Code is gone on with at the effort that it last answered with', async () => {
  /** @param {import('../server/claude-model.js').LastAnswer} answer */
  const reopenedAfter = async (answer) => {
    const { view, typed } = await startingWithChoices({ claudeModelOf: async () => answer });
    await view.carryOut('reopenSession', { session: closedOnes.claude });
    return typed();
  };

  assert.deepEqual([await reopenedAfter({ model: 'claude-test', at: 1, effort: 'low' }), await reopenedAfter({ model: 'claude-test', at: 1 })], [
    [`claude --resume ${closedOnes.claude} --effort low`],
    [`claude --resume ${closedOnes.claude}`],
  ]);
});

// Antigravity CLI starts in a new tab by its command, and an agy conversation goes on — reopened from the page in a tab
// of its folder — by its id, as agy --conversation <id> does
test('createTab_Should_StartAgy_AndReopenItsConversationByItsId', async () => {
  const herdr = tabsHerdr();
  const conversation = '9342f993-b892-4839-845d-ce2d261b092e';
  const view = viewOf({ herdr: herdr.run, agyCommand: 'agy-yolo', sessions: sessionsOf({ id: conversation, agent: 'agy' }) });

  const outcomes = [await view.carryOut('createTab', { tab: 'w2:t1', start: 'agy' }), await view.carryOut('reopenSession', { session: conversation })];

  assert.deepEqual({ outcomes, commands: herdr.changes.filter((change) => change.startsWith('pane send-text')) }, {
    outcomes: [{ ok: true, target: '#/pane/w2:p3' }, { ok: true, target: `#/${conversation}` }],
    commands: ['pane send-text w2:p3 agy-yolo', `pane send-text w5:p1 agy-yolo --conversation ${conversation}`],
  });
});

// An agy conversation resumed by the viewer goes on with the threshold kept for it — AGY_CLI_AUTO_COMPACT_OVERRIDE set for
// that start alone: ahead of the command in a POSIX shell; in PowerShell set ahead and taken away once agy is done, the
// tab's shell left as it was. A conversation with none kept starts as ever
test('reopen_Should_ResumeAgyConversationWithItsThreshold_ForThatStartAlone', async () => {
  const conversation = '9342f993-b892-4839-845d-ce2d261b092e';
  const other = '5b1d7c2e-8a3f-4e6d-9c0b-2a1e3f4d5c6b';
  const state = stateIn(tempDir('ccw-agy-compact-'));
  await state.agyCompact.set(conversation, '800K');
  /** @param {'posix' | 'powershell'} shell */
  const commandsIn = async (shell) => {
    const herdr = tabsHerdr();
    const sessions = sessionsOf({ id: conversation, agent: 'agy' }, { id: other, agent: 'agy' });
    const view = viewOf({ herdr: herdr.run, state, sessions, agyCommand: 'agy-yolo', restart: { env: [], shell, endProcess: async () => true } });
    await view.carryOut('reopenSession', { session: conversation });
    await view.carryOut('reopenSession', { session: other });
    return herdr.changes.filter((change) => change.startsWith('pane send-text'));
  };

  assert.deepEqual(
    { posix: await commandsIn('posix'), powershell: await commandsIn('powershell') },
    {
      posix: [`pane send-text w5:p1 AGY_CLI_AUTO_COMPACT_OVERRIDE=800K agy-yolo --conversation ${conversation}`, `pane send-text w5:p1 agy-yolo --conversation ${other}`],
      powershell: [
        `pane send-text w5:p1 $env:AGY_CLI_AUTO_COMPACT_OVERRIDE='800K'; agy-yolo --conversation ${conversation}; Remove-Item Env:AGY_CLI_AUTO_COMPACT_OVERRIDE`,
        `pane send-text w5:p1 agy-yolo --conversation ${other}`,
      ],
    },
  );
});

// The page sends where an agy session is to compact with its restart
test('An agy session restarts with the threshold told, kept for it until another one is, or null for its own', async () => {
  const conversation = 'c2da1db1-1271-4baa-aac2-0f4026b2453a';
  const agyRuns = async () => [{ serverPid: 101, folder: 'D:\\shop', conversation, print: false, ended: false, startedAt: 1000 }];
  const state = stateIn(tempDir('ccw-agy-compact-'));
  /** @param {{ compactAt?: string | null }} told */
  const restartedWith = async (told) => {
    const { view, typed } = runningTab({ pane: { agent: 'agy' } }, { state, agyRuns, agyCommand: 'agy' });
    await view.carryOut('restartSession', { session: conversation, variables: 'none', launcher: 'as-it-ran', ...told });
    return typed();
  };

  const started = [await restartedWith({ compactAt: '800K' }), await restartedWith({}), await restartedWith({ compactAt: null }), await restartedWith({})];

  const [with800K, plainly] = [[`pane send-text w2:p1 AGY_CLI_AUTO_COMPACT_OVERRIDE=800K agy --conversation ${conversation}`], [`pane send-text w2:p1 agy --conversation ${conversation}`]];
  assert.deepEqual(started, [with800K, with800K, plainly, plainly]);
});

test('reopen_Should_KeepGptLauncherAndModel_ForSessionStartedOutsideViewer', async () => {
  const herdr = tabsHerdr();
  const view = viewOf({
    herdr: herdr.run,
    sessions: sessionsOf({ id: running }),
    claudeCommand: 'claude-normal',
    claudeGptCommand: 'claude-via-gpt',
    claudeModelOf: async () => ({ model: 'gpt-6.1-sol', at: Date.parse('2026-10-31T10:00:00Z') }),
  });

  const outcome = await view.carryOut('reopenSession', { session: running });

  assert.deepEqual({ outcome, commands: herdr.changes.filter((change) => change.startsWith('pane send-text')) }, {
    outcome: { ok: true, target: `#/${running}` },
    commands: [`pane send-text w5:p1 claude-via-gpt --resume ${running} --model 'gpt-6.1-sol'`],
  });
});

test('reopen_Should_KeepGptLauncherAfterRestart_WhenSessionHasNotAnsweredYet', async () => {
  /** @type {FakePane[]} */
  const panes = [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop' }];
  /** @type {unknown[]} */
  const records = [];
  const herdr = tabsHerdr({ panes });
  const dir = tempDir('ccw-gpt-');
  const startViewer = () => viewOf({ herdr: herdr.run, readRecords: async () => records, dir, claudeCommand: 'claude-normal', claudeGptCommand: 'claude-via-gpt' });
  const view = startViewer();
  await view.carryOut('createTab', { tab: 'w2:t1', start: 'claude-gpt' });
  panes.push({ pane_id: 'w2:p3', workspace_id: 'w2', tab_id: 'w2:t3', cwd: 'D:/shop', agent: 'claude', pid: 101 });
  records.push(runningRecord);
  await view.history();
  panes.pop();
  records.pop();
  await view.history();

  await startViewer().carryOut('reopenSession', { session: running });

  assert.deepEqual(herdr.changes.filter((change) => change.startsWith('pane send-text')), [
    'pane send-text w2:p3 claude-via-gpt',
    `pane send-text w2:p4 claude-via-gpt --resume ${running}`,
  ]);
});

/** @param {import('../public/model/herdr.js').HerdrLayout} layout */
const tabNames = (layout) => layout.workspaces.flatMap((workspace) => workspace.tabs.map((tab) => tab.label));

// A tab named from the page gets its name in herdr — on one line — and the page sees it at once, not after the next look
test('renameTab_Should_NameTabInHerdr_And_ShowNameAtOnce', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr);
  await view.layout();

  const outcome = await view.carryOut('renameTab', { tab: 'w2:t1', label: '  checkout\n  fix ' });

  assert.deepEqual({ outcome, changes: herdr.changes, names: tabNames(await view.layout()) }, { outcome: { ok: true }, changes: ['tab rename w2:t1 checkout fix'], names: ['checkout fix', 'tests'] });
});

// An icon put on a tab or a workspace from the page goes first among those used last — told with the layout, kept
// over a restart; a name changed with its icon as it was, or one with no icon, uses none
test('recentIcons_Should_KeepIconsPutOnTabsAndWorkspaces_TheLatestFirst', async () => {
  const herdr = tabsHerdr();
  const folder = tempDir('ccw-recent-icons-');
  const view = viewOf({ herdr: herdr.run, dir: folder, refreshMs: 60_000 });
  const none = (await view.layout()).recentIcons;

  await view.carryOut('renameTab', { tab: 'w2:t1', label: '🧪 checkout' });
  await view.carryOut('setWorkspaceIcon', { workspace: 'w2', icon: 'lucide:wallet@green' });
  await view.carryOut('renameTab', { tab: 'w2:t2', label: '🐞 tests' });
  await view.carryOut('renameTab', { tab: 'w2:t1', label: '🧪 checkout fix' });
  await view.carryOut('renameWorkspace', { workspace: 'w2', label: 'web' });

  assert.deepEqual(
    { none, told: (await view.layout()).recentIcons, kept: await openViewerState(folder).recentIcons.all() },
    { none: undefined, told: ['🐞', 'lucide:wallet@green', '🧪'], kept: ['🐞', 'lucide:wallet@green', '🧪'] },
  );
});

// A tab dragged on the page to another place among its workspace's tabs moves there in herdr — the place counted
// between the tabs as they stood, the last one's end after it — and the page sees the order at once
test('moveTab_Should_MoveTabInHerdr_And_ShowOrderAtOnce', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr);
  await view.layout();

  const outcome = await view.carryOut('moveTab', { tab: 'w2:t1', place: 2 });

  assert.deepEqual({ outcome, changes: herdr.changes, names: tabNames(await view.layout()) }, { outcome: { ok: true }, changes: ['tab move w2:t1 2'], names: ['tests', '1'] });
});

// Some of a command the viewer keeps itself, once herdr has done its part
test('A tab renamed shows its new name at the next look, though the viewer had no room to keep the icon put on it', async () => {
  const state = stateIn(tempDir('ccw-full-disk-'));
  const use = async () => {
    throw new Error('no space left on the disk');
  };
  const view = viewOf({ herdr: tabsHerdr().run, refreshMs: 60_000, state: { ...state, recentIcons: { ...state.recentIcons, use } } });
  const name = async () => (await view.layout()).workspaces[0]?.tabs[0]?.label;
  const before = await name();

  await assert.rejects(view.carryOut('renameTab', { tab: 'w2:t1', label: '🚀 launch' }), /no space left/);

  assert.notEqual(before, '🚀 launch');
  assert.equal(await name(), '🚀 launch');
});

// A workspace dragged in the sidebar moves among the others in herdr, so it stands there on every device
test('moveWorkspace_Should_MoveWorkspaceInHerdr', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr);
  assert.deepEqual({ outcome: await view.carryOut('moveWorkspace', { workspace: 'w2', place: 1 }), changes: herdr.changes }, { outcome: { ok: true }, changes: ['workspace move w2 1'] });
});

// The workspaces' groups come with what herdr shows — the ones with a workspace open, in their order — a workspace put in
// one, a group renamed or moved seen at once; a name is one line, and of no words it is refused
test('groups_Should_ComeWithLayout_AsWorkspacesArePutInThem', async () => {
  const run = fakeHerdr({ workspaces: ['w1', 'w2', 'w3'].map((id) => ({ workspace_id: id, label: id })) });
  const state = stateIn(tempDir('ccw-groups-'));
  await state.workspaceGroups.put('closed', 'Closed');
  const view = viewOf({ herdr: run, state, refreshMs: 60_000, trust: { looks: 1, stepMs: 0 } });
  const told = async () => {
    const { groups, workspaces } = await view.layout();
    return [groups, workspaces.map((workspace) => workspace.group)];
  };
  const none = await told();

  const outcomes = [await view.carryOut('groupWorkspace', { workspace: 'w1', group: ' Side \n projects ' }), await view.carryOut('groupWorkspace', { workspace: 'w3', group: 'Work' }), await view.carryOut('groupWorkspace', { workspace: 'w2', group: '  ' }), await view.carryOut('groupWorkspace', { workspace: 'w9', group: 'Work' })];
  const made = await told();
  outcomes.push(await view.carryOut('moveGroup', { group: 'Work', before: 'Side projects' }));
  const [moved] = await told();
  outcomes.push(await view.carryOut('renameGroup', { group: 'Side projects', name: ' Home ' }), await view.carryOut('renameGroup', { group: 'Home', name: ' ' }), await view.carryOut('groupWorkspace', { workspace: 'w3', group: null }));

  assert.deepEqual(
    { none, made, moved, now: await told() },
    { none: [undefined, [undefined, undefined, undefined]], made: [['Side projects', 'Work'], ['Side projects', undefined, 'Work']], moved: ['Work', 'Side projects'], now: [['Home'], ['Home', undefined, undefined]] },
  );
  assert.deepEqual(outcomes.map((outcome) => (outcome.ok ? 'ok' : outcome.error)), ['ok', 'ok', 'empty', 'failed', 'ok', 'ok', 'empty', 'ok']);
});

// A tab dragged onto another workspace goes there: herdr moves its first pane into a new tab of that workspace, named as
// it was — one nobody named numbered there anew — and its other panes into that tab beside it; what runs in them goes
// on, under the new ids herdr gives the panes, told with their old ones. A tab already in that workspace, or a tab or
// workspace herdr has not, is not moved
test('moveTabToWorkspace_Should_MoveItsPanesIntoNewTabThere_NamedAsItWas', async () => {
  /** @type {string[]} */
  const changes = [];
  const shown = fakeHerdr({
    workspaces: [{ workspace_id: 'w2', label: 'garden' }, { workspace_id: 'w3', label: 'recipes' }],
    tabs: [
      { tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'seeds', agent_status: 'idle' },
      { tab_id: 'w2:t2', workspace_id: 'w2', number: 2, label: '2', agent_status: 'idle' },
      { tab_id: 'w3:t1', workspace_id: 'w3', number: 1, label: 'soups', agent_status: 'idle' },
    ],
    panes: [
      { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/dev/garden' },
      { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/dev/garden' },
      { pane_id: 'w2:p3', workspace_id: 'w2', tab_id: 'w2:t2', cwd: 'D:/dev/garden' },
      { pane_id: 'w3:p1', workspace_id: 'w3', tab_id: 'w3:t1', cwd: 'D:/dev/garden' },
    ],
  });
  let made = 1;
  let panesThere = 1;
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    if (args[0] !== 'pane' || args[1] !== 'move') return shown(args);
    changes.push(args.join(' '));
    made += args.includes('--new-tab') ? 1 : 0;
    panesThere += 1;
    return { ok: true, json: { result: { type: 'pane_moved', move_result: { changed: true, created_tab: args.includes('--new-tab') ? { tab_id: `w3:t${made}` } : null, pane: { pane_id: `w3:p${panesThere}` } } } }, text: '' };
  };
  const view = viewOf({ herdr: run });

  const outcomes = [await view.carryOut('moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w3' }), await view.carryOut('moveTabToWorkspace', { tab: 'w2:t2', workspace: 'w3' }), await view.carryOut('moveTabToWorkspace', { tab: 'w3:t1', workspace: 'w3' }), await view.carryOut('moveTabToWorkspace', { tab: 'w2:t9', workspace: 'w3' }), await view.carryOut('moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w9' })];

  assert.deepEqual(
    { outcomes, changes },
    {
      outcomes: [
        { ok: true, panes: [{ from: 'w2:p1', to: 'w3:p2' }, { from: 'w2:p2', to: 'w3:p3' }] },
        { ok: true, panes: [{ from: 'w2:p3', to: 'w3:p4' }] },
        { ok: false, error: 'failed' },
        { ok: false, error: 'failed' },
        { ok: false, error: 'failed' },
      ],
      changes: [
        'pane move w2:p1 --new-tab --workspace w3 --label seeds --no-focus',
        'pane move w2:p2 --tab w3:t2 --split right --no-focus',
        'pane move w2:p3 --new-tab --workspace w3 --no-focus',
      ],
    },
  );
});

// herdr's reply is another version's, or lacks what it told before
test('A tab whose new place herdr does not tell is not moved further, and a pane without a new id is left out of what is told', async () => {
  const shown = fakeHerdr({
    workspaces: [{ workspace_id: 'w2', label: 'garden' }, { workspace_id: 'w3', label: 'recipes' }],
    tabs: [{ tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'seeds', agent_status: 'idle' }],
    panes: ['w2:p1', 'w2:p2'].map((id) => ({ pane_id: id, workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/dev/garden' })),
  });
  /** Moves the tab, herdr telling this of each pane in turn. @param {readonly object[]} told */
  const moving = async (...told) => {
    let moves = 0;
    /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
    const herdr = async (args) => (args[1] === 'move' ? { ok: true, json: { result: { move_result: told[moves++] } }, text: '' } : shown(args));
    const outcome = await viewOf({ herdr }).carryOut('moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w3' });
    return { outcome, moves };
  };

  assert.deepEqual(
    [await moving({ pane: { pane_id: 'w3:p2' } }), await moving({ created_tab: { tab_id: 'w3:t2' } }, { pane: { pane_id: 'w3:p3' } })],
    [{ outcome: { ok: false, error: 'failed' }, moves: 1 }, { outcome: { ok: true, panes: [{ from: 'w2:p2', to: 'w3:p3' }] }, moves: 2 }],
  );
});

// A tab closed from the page is closed in herdr — what runs in it stops — and is gone from the page at once
test('closeTab_Should_CloseTabInHerdr_And_LeaveItOutAtOnce', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr);
  await view.layout();

  const outcome = await view.carryOut('closeTab', { tab: 'w2:t2' });

  assert.deepEqual({ outcome, changes: herdr.changes, names: tabNames(await view.layout()) }, { outcome: { ok: true }, changes: ['tab close w2:t2'], names: ['1'] });
});

// "Open in herdr" over a session takes herdr to its tab — the tab's workspace with it; what herdr refuses is told
test('focusTab_Should_TakeHerdrToTab_And_TellWhatWasNotDone', async () => {
  const herdr = tabsHerdr();
  const refusing = tabsHerdr({ fails: true });

  const outcomes = [await (await tabsView(herdr)).carryOut('focusTab', { tab: 'w2:t2' }), await (await tabsView(refusing)).carryOut('focusTab', { tab: 'w2:t2' })];

  assert.deepEqual({ outcomes, changes: herdr.changes }, { outcomes: [{ ok: true }, { ok: false, error: 'failed' }], changes: ['tab focus w2:t2'] });
});

// A page may have been shown a tab's name seconds ago, and so may the viewer: it names a tab by itself only if herdr has it named so
// still, or the name that its user has just typed would be gone. The next look at herdr shows the new one
test('renameTabFrom names a tab only while it has the name it is taken for', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr);
  const label = async () => (await view.layout()).workspaces.flatMap(({ tabs }) => tabs).find(({ id }) => id === 'w2:t1')?.label;
  await view.layout();
  await herdr.run(['tab', 'rename', 'w2:t1', 'prices']);

  const outcomes = [await view.renameTabFrom({ tab: 'w2:t1', from: '1', to: 'checkout' }), await view.renameTabFrom({ tab: 'w2:t9', from: '1', to: 'checkout' })];
  assert.deepEqual([outcomes, await label()], [[false, false], 'prices']);

  assert.deepEqual([await view.renameTabFrom({ tab: 'w2:t1', from: 'prices', to: 'checkout' }), await label()], [true, 'checkout']);
  assert.equal(await (await tabsView(tabsHerdr({ fails: true }))).renameTabFrom({ tab: 'w2:t1', from: '1', to: 'checkout' }), false);
});

/**
 * herdr whose plugins have these actions; what is run of them is recorded, and is over at the second look at its log.
 * @param {readonly object[]} actions
 * @param {{ exit?: number, stderr?: string }} [ends]
 */
function herdrWithPlugins(actions, { exit = 0, stderr = '' } = {}) {
  const tabs = tabsHerdr();
  /** @type {string[]} */
  const ran = [];
  let looks = 0;
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    if (args[0] !== 'plugin') return tabs.run(args);
    /** @param {object} result @returns {import('../server/composer.js').HerdrReply} */
    const told = (result) => ({ ok: true, json: { result }, text: '' });
    if (args[1] === 'actions') return told({ type: 'plugin_action_list', actions });
    if (args[1] === 'logs') return told({ logs: [{ log_id: 'log-1', status: 'failed', exit_code: 9 }, { log_id: 'log-2', ...(looks++ === 0 ? { status: 'running' } : { status: exit === 0 ? 'succeeded' : 'failed', exit_code: exit, stderr }) }] });
    ran.push(args.slice(2).join(' '));
    return told({ type: 'plugin_action_invoked', log: { log_id: 'log-2', status: 'running' } });
  };
  return { herdr: { run, changes: tabs.changes }, ran };
}

const sortTabs = { plugin_id: 'tab-tools', action_id: 'sort', title: 'Sort its panes', contexts: ['pane', 'tab'], platforms: ['windows', 'linux', 'macos'] };

// herdr's plugins may have actions for a tab: the page is told those that run on this computer, for the tab's menu
test('layout_Should_TellActionsPluginsHaveForTab', async () => {
  const { herdr } = herdrWithPlugins([
    sortTabs,
    { plugin_id: 'tab-tools', action_id: 'stamp', title: 'Stamp it', contexts: ['tab'], platforms: null },
    { plugin_id: 'tab-tools', action_id: 'sort-amiga', title: 'Sort its panes', contexts: ['tab'], platforms: ['amiga'] },
    { plugin_id: 'viewer', action_id: 'open', title: 'Open the viewer', contexts: ['workspace'] },
    { plugin_id: 'viewer', action_id: 'ping', title: 'Ping' },
  ]);

  assert.deepEqual((await (await tabsView(herdr)).layout()).tabActions, [{ plugin: 'tab-tools', action: 'sort', title: 'Sort its panes' }, { plugin: 'tab-tools', action: 'stamp', title: 'Stamp it' }]);
  assert.equal((await (await tabsView(tabsHerdr())).layout()).tabActions, undefined);
});

// herdr runs an action beside, and tells in its log how that ended: the page hears once it is over, and why it failed in the
// plugin's own words. What is not an action for a tab is not run
test('runTabAction_Should_WaitForItsEnd_AndTellWhyItFailed', async () => {
  const done = herdrWithPlugins([sortTabs]);
  const failing = herdrWithPlugins([sortTabs], { exit: 1, stderr: 'Nothing to sort:\n  it has one pane\n' });
  const asked = { tab: 'w2:t2', plugin: 'tab-tools', action: 'sort' };

  const outcomes = [
    await (await tabsView(done.herdr)).carryOut('runTabAction', asked),
    await (await tabsView(failing.herdr)).carryOut('runTabAction', asked),
    await (await tabsView(done.herdr)).carryOut('runTabAction', { ...asked, action: 'wipe' }),
  ];

  assert.deepEqual({ outcomes, ran: done.ran }, { outcomes: [{ ok: true }, { ok: false, error: 'failed', why: 'Nothing to sort: it has one pane' }, { ok: false, error: 'failed' }], ran: ['tab-tools sort w2:t2'] });
});

// A name of nothing but spaces is not sent; what herdr refuses is told, and the page keeps the tabs as they are
test('renameTab_And_closeTab_Should_TellWhatWasNotDone', async () => {
  const quiet = tabsHerdr();
  const refusing = tabsHerdr({ fails: true });
  const refusingView = await tabsView(refusing);

  const outcomes = [await (await tabsView(quiet)).carryOut('renameTab', { tab: 'w2:t1', label: ' \n ' }), await refusingView.carryOut('renameTab', { tab: 'w2:t1', label: 'checkout' }), await refusingView.carryOut('closeTab', { tab: 'w2:t2' })];

  assert.deepEqual({ outcomes, unsent: quiet.changes }, { outcomes: [{ ok: false, error: 'empty' }, { ok: false, error: 'failed' }, { ok: false, error: 'failed' }], unsent: [] });
});

// A workspace renamed from the page gets its name in herdr — on one line — and one closed is closed there; a name of
// nothing is not sent, and what herdr refuses is told
test('renameWorkspace_And_closeWorkspace_Should_ChangeWorkspaceInHerdr', async () => {
  const herdr = tabsHerdr();
  const refusing = tabsHerdr({ fails: true });
  const view = await tabsView(herdr);

  const outcomes = [await view.carryOut('renameWorkspace', { workspace: 'w2', label: '  shop\n  front ' }), await view.carryOut('renameWorkspace', { workspace: 'w2', label: ' \n ' }), await view.carryOut('closeWorkspace', { workspace: 'w2' }), await (await tabsView(refusing)).carryOut('closeWorkspace', { workspace: 'w2' })];

  assert.deepEqual({ outcomes, changes: herdr.changes }, { outcomes: [{ ok: true }, { ok: false, error: 'empty' }, { ok: true }, { ok: false, error: 'failed' }], changes: ['workspace rename w2 shop front', 'workspace close w2'] });
});

// A new tab opens beside the one it is asked from — right after it among its workspace's tabs, in its folder — under
// the name it is given, and the page goes to it; for Claude Code the command the viewer was told to start it with is
// typed into it
test('createTab_Should_OpenTabRightAfterOne_And_StartClaudeWithItsCommand', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr, 'claude-fast');
  await view.layout();

  const outcomes = [await view.carryOut('createTab', { tab: 'w2:t1', start: 'shell' }), await view.carryOut('createTab', { tab: 'w2:t1', start: 'claude', label: '  slow  tests ' })];

  assert.deepEqual(
    { outcomes, started: herdr.changes.filter((change) => change.startsWith('pane ')), tabs: tabNames(await view.layout()) },
    {
      outcomes: [
        { ok: true, target: '#/pane/w2:p3' },
        { ok: true, target: '#/pane/w2:p4' },
      ],
      started: ['pane send-text w2:p4 claude-fast', 'pane send-keys w2:p4 enter'],
      tabs: ['1', 'slow tests', '3', 'tests'],
    },
  );
});

// What is typed into a new tab before its shell shows its prompt may be lost: the command waits for it
test('createTab_Should_TypeItsCommand_OnceTheShellShowsItsPrompt', async () => {
  const herdr = tabsHerdr({ screens: ['', '', 'PS D:\\shop> '] });
  /** @type {string[]} */
  const order = [];
  const view = await tabsView({
    ...herdr,
    run: async (args) => {
      const reply = await herdr.run(args);
      if (args[1] === 'read') order.push(reply.ok ? reply.text : 'unread');
      if (args[1] === 'send-text') order.push('typed');
      return reply;
    },
  });

  await view.carryOut('createTab', { tab: 'w2:t1', start: 'codex' });

  assert.deepEqual(order, ['', '', 'PS D:\\shop> ', 'typed']);
});

// A new tab asked for in a folder of its own opens there — spaces around it dropped, ~ for the home folder; a folder
// that is not there opens nothing
test('createTab_Should_OpenTabInFolderAskedFor_AndRefuseOneNotThere', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr, 'claude-fast');
  await view.layout();
  const folder = tempDir('ccw-tab-folder-');

  const outcomes = [
    await view.carryOut('createTab', { tab: 'w2:t1', start: 'shell', folder: `  ${folder} ` }),
    await view.carryOut('createTab', { tab: 'w2:t1', start: 'shell', folder: join(folder, 'missing') }),
    await view.carryOut('createTab', { tab: 'w2:t1', start: 'shell', folder: '~' }),
  ];

  assert.deepEqual(
    { outcomes, changes: herdr.changes },
    {
      outcomes: [{ ok: true, target: '#/pane/w2:p3' }, { ok: false, error: 'no-folder' }, { ok: true, target: '#/pane/w2:p4' }],
      changes: [`tab create --workspace w2 --cwd ${folder}`, 'tab move w2:t3 1', `tab create --workspace w2 --cwd ${homedir()}`, 'tab move w2:t4 1'],
    },
  );
});

// Every session seen in a herdr pane is kept with its tab; once its pane is gone — the viewer restarted meanwhile — it
// is closed, and still there to be found
test('history_Should_KeepSessionWithItsTab_AndCloseItOnceItsPaneIsGone', async () => {
  const dir = tempDir('ccw-workspaces-');
  const inTab = fakeHerdr({
    workspaces: tripPlans.workspaces,
    tabs: [{ tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'hotels', agent_status: 'idle' }],
    panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:\trip_plans', agent: 'claude', pid: 101 }],
  });
  /** @param {import('../public/model/history.js').Place | undefined} place */
  const where = (place) => (place === undefined ? undefined : { workspace: place.workspace, tab: place.tab, folder: place.folder, open: place.open });

  const whileOpen = where((await viewOf({ herdr: inTab, records: [runningRecord], dir }).history())[running]);
  const afterClose = where((await viewOf({ herdr: fakeHerdr({ workspaces: tripPlans.workspaces }), dir }).history())[running]);

  assert.deepEqual([whileOpen, afterClose], [
    { workspace: 'trip_plans', tab: 'hotels', folder: 'D:\trip_plans', open: true },
    { workspace: 'trip_plans', tab: 'hotels', folder: 'D:\trip_plans', open: false },
  ]);
});

// /clear, /new, /resume: the process in a tab's pane goes on with another session — the two are the tab's conversations,
// one after the other, kept with its terminal
test('history_Should_KeepConversationsOfOneTab_WithItsTerminal_When_ItsProcessGoesOnWithAnotherSession', async () => {
  const cleared = '5b0e8d14-3333-4444-8555-a66677778888';
  const records = [runningRecord];
  const inTab = fakeHerdr({
    workspaces: tripPlans.workspaces,
    tabs: [{ tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'hotels', agent_status: 'idle' }],
    panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', terminal_id: 'term_65cd672d541fe1d', cwd: 'D:\\trip_plans', agent: 'claude', pid: 101 }],
  });
  const view = viewOf({ herdr: inTab, records });
  await view.history();
  records[0] = { ...runningRecord, sessionId: cleared, updatedAt: 2 };

  const history = await view.history();

  assert.deepEqual([history[running], history[cleared]].map((place) => (place === undefined ? undefined : { terminal: place.terminal, open: place.open })), [
    { terminal: 'term_65cd672d541fe1d', open: false },
    { terminal: 'term_65cd672d541fe1d', open: true },
  ]);
});

// The page asks for the history every few seconds and is told "not changed" while nothing has: an open session's place
// does not carry when it was last seen — it is seen now
test('history_Should_StayTheSame_WhileNothingChanges', async () => {
  const inTab = fakeHerdr({
    workspaces: tripPlans.workspaces,
    tabs: [{ tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'hotels', agent_status: 'idle' }],
    panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:\trip_plans', agent: 'claude', pid: 101 }],
  });
  const view = viewOf({ herdr: inTab, records: [runningRecord] });

  const first = JSON.stringify(await view.history());
  await new Promise((done) => setTimeout(done, 5));
  const later = JSON.stringify(await view.history());

  assert.equal(later, first);
});

/**
 * A herdr view whose history already holds these sessions, closed: Claude Code starts with claude-fast.
 * @param {ReturnType<typeof tabsHerdr>} herdr
 * @param {Record<string, Partial<import('../public/model/history.js').Place>>} closed
 * @param {readonly import('../server/codex-live.js').LiveThread[]} [threads]
 * @param {{ sessions?: import('../server/herdr-view.js').KnownSessions, lastPrompts?: Readonly<Record<string, string>> }} [known] -
 *   sessions: none is listed unless told; lastPrompts: of the threads
 */
async function viewWithHistory(herdr, closed, threads = [], { sessions = sessionsOf(), lastPrompts = {} } = {}) {
  const folder = tempDir('ccw-workspaces-');
  const kept = Object.fromEntries(Object.entries(closed).map(([session, place]) => [session, { earlierTabs: [], open: false, firstSeen: 1, lastSeen: 2, ...place }]));
  await writeFile(join(folder, 'workspaces.json'), JSON.stringify(kept));
  return viewOf({
    herdr: herdr.run,
    codexThreads: async () => threads,
    codexPrompts: { last: async (thread) => lastPrompts[thread], has: async () => false },
    sessions,
    dir: folder,
    refreshMs: 60_000,
    claudeCommand: 'claude-fast',
    codexCommand: 'codex-yolo',
  });
}

/** A session that ran before. */
const closed = 'c105ed00-1111-4222-8333-944455556609';

// A closed session opens where it was: a new tab of its workspace, named as before, in its folder, Claude Code resuming
// it; the page stays on its feed
test('reopen_Should_OpenSessionInItsWorkspace_InTabNamedAsBefore', async () => {
  const herdr = tabsHerdr();
  const view = await viewWithHistory(herdr, { [closed]: { workspace: 'web', tab: 'checkout fix', folder: 'D:/web' } }, [], { sessions: sessionsOf({ id: closed, cwd: 'D:/elsewhere' }) });

  const outcome = await view.carryOut('reopenSession', { session: closed });

  assert.deepEqual({ outcome, changes: herdr.changes }, {
    outcome: { ok: true, target: `#/${closed}` },
    changes: ['tab create --workspace w2 --cwd D:/web', 'tab rename w2:t3 checkout fix', `pane send-text w2:p3 claude-fast --resume ${closed}`, 'pane send-keys w2:p3 enter'],
  });
});

// A conversation whose tab is still open — another one going on in it — opens in a copy of the tab, not in a second
// tab of the same name
test('reopen_Should_NameNewTabAsCopy_When_TabItRanInIsStillOpen', async () => {
  const herdr = tabsHerdr();
  const view = await viewWithHistory(herdr, { [closed]: { workspace: 'web', tab: 'tests', folder: 'D:/web' } });

  await view.carryOut('reopenSession', { session: closed });

  assert.deepEqual(herdr.changes.filter((change) => change.startsWith('tab rename')), ['tab rename w2:t3 tests::1']);
});

// Codex as Claude Code: a new tab starts it with the command the viewer was told to start it with, and a closed Codex
// session opens where it ran, Codex resuming it
test('createTab_And_reopen_Should_StartCodexWithItsCommand_AndResumeCodexSession', async () => {
  const herdr = tabsHerdr();
  const view = await viewWithHistory(herdr, { [closed]: { workspace: 'web', tab: 'limits', folder: 'D:/web' } }, [], { sessions: sessionsOf({ id: closed, agent: 'codex' }) });
  await view.layout();

  const outcomes = [await view.carryOut('createTab', { tab: 'w2:t1', start: 'codex' }), await view.carryOut('reopenSession', { session: closed })];

  assert.deepEqual(
    { outcomes, changes: herdr.changes },
    {
      outcomes: [
        { ok: true, target: '#/pane/w2:p3' },
        { ok: true, target: `#/${closed}` },
      ],
      changes: ['tab create --workspace w2 --cwd D:/shop', 'tab move w2:t3 1', 'pane send-text w2:p3 codex-yolo', 'pane send-keys w2:p3 enter', 'tab create --workspace w2 --cwd D:/web', 'tab rename w2:t4 limits', `pane send-text w2:p4 codex-yolo resume ${closed}`, 'pane send-keys w2:p4 enter'],
    },
  );
});

// Codex started in a new tab from the page shows its thread at once — its feed, before the first message — however many
// threads not written yet Codex holds open elsewhere: the first one made after it started
test('createTab_Should_ShowCodexStartedThere_ByTheFirstThreadMadeAfterItStarted', async () => {
  /** A thread Codex opened, nothing sent in it yet, made at this time: its id a UUID of version 7. @param {number} at @param {string} tail */
  const unwritten = (at, tail) => {
    const hex = at.toString(16).padStart(12, '0');
    return { id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7aaa-8bbb-${tail}`, cwd: undefined, name: undefined, activeAt: undefined };
  };
  const older = unwritten(Date.now() - 86_400_000, '000000000001');
  const other = unwritten(Date.now() - 3_600_000, '000000000002');
  const herdr = tabsHerdr({ panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop' }, { pane_id: 'w2:p3', workspace_id: 'w2', tab_id: 'w2:t3', cwd: 'D:/shop', agent: 'codex' }] });
  /** @type {import('../server/codex-live.js').LiveThread[]} */
  const threads = [older, other];
  const view = viewOf({ herdr: herdr.run, codexThreads: async () => threads });
  const sessionOf = async () => (await view.layout()).workspaces.flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes)).find((pane) => pane.id === 'w2:p3')?.session;

  const before = await sessionOf();
  await view.carryOut('createTab', { tab: 'w2:t1', start: 'codex' });
  const fresh = unwritten(Date.now() + 500, '000000000003');
  threads.push(fresh);
  const after = await sessionOf();

  assert.deepEqual({ before, after }, { before: undefined, after: fresh.id });
});

// A tab duplicated from the page: a new tab in its workspace and folder, named "<its name>::<the first number not
// taken>" — a copy of a copy counted on from the same name — the session in it forked: Claude Code resumes it as a new
// session, Codex forks its thread; a tab with no session gets a shell in its folder; the page goes to the new tab
test('duplicateTab_Should_OpenTabInItsFolder_ForkingItsSession', async () => {
  const copied = '1c2d3e4f-1111-4222-8333-944455556666';
  const thread = '01a13a06-5376-7481-9aa7-ec19297d2f7c';
  const tab = (/** @type {number} */ number, /** @type {string} */ label) => ({ tab_id: `w2:t${number}`, workspace_id: 'w2', number, label, agent_status: 'idle' });
  const herdr = tabsHerdr({
    opened: [tab(1, 'checkout fix'), tab(2, 'checkout fix::1'), tab(3, 'limits'), tab(4, '4')],
    panes: [
      { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101 },
      { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t2', cwd: 'D:/shop', agent: 'claude', pid: 202 },
      { pane_id: 'w2:p3', workspace_id: 'w2', tab_id: 'w2:t3', cwd: 'D:/web', agent: 'codex', terminal_title_stripped: 'Limits | web' },
      { pane_id: 'w2:p4', workspace_id: 'w2', tab_id: 'w2:t4', cwd: 'D:/notes' },
    ],
  });
  const view = viewOf({
    herdr: herdr.run,
    records: [runningRecord, { ...runningRecord, pid: 202, sessionId: copied }],
    codexThreads: async () => [{ id: thread, cwd: 'D:/web', name: 'Limits', activeAt: 1 }],
    refreshMs: 60_000,
    claudeCommand: 'claude-fast',
    codexCommand: 'codex-yolo',
  });

  const outcomes = [await view.carryOut('duplicateTab', { tab: 'w2:t1' }), await view.carryOut('duplicateTab', { tab: 'w2:t3' }), await view.carryOut('duplicateTab', { tab: 'w2:t4' }), await view.carryOut('duplicateTab', { tab: 'w2:t2' })];

  assert.deepEqual(
    { outcomes, changes: herdr.changes.filter((change) => !change.startsWith('tab move')) },
    {
      outcomes: ['w2:p5', 'w2:p6', 'w2:p7', 'w2:p8'].map((pane) => ({ ok: true, target: `#/pane/${pane}` })),
      changes: [
        'tab create --workspace w2 --cwd D:/shop',
        'tab rename w2:t5 checkout fix::2',
        `pane send-text w2:p5 claude-fast --resume ${running} --fork-session`,
        'pane send-keys w2:p5 enter',
        'tab create --workspace w2 --cwd D:/web',
        'tab rename w2:t6 limits::1',
        `pane send-text w2:p6 codex-yolo fork ${thread}`,
        'pane send-keys w2:p6 enter',
        'tab create --workspace w2 --cwd D:/notes',
        'tab rename w2:t7 4::1',
        'tab create --workspace w2 --cwd D:/shop',
        'tab rename w2:t8 checkout fix::3',
        `pane send-text w2:p8 claude-fast --resume ${copied} --fork-session`,
        'pane send-keys w2:p8 enter',
      ],
    },
  );
});

// A tab's copy opens right after it among its workspace's tabs — herdr would put it after the last — the page going to it
test('duplicateTab_Should_OpenCopyRightAfterItsTab', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr);
  await view.layout();

  const outcome = await view.carryOut('duplicateTab', { tab: 'w2:t1' });

  assert.deepEqual({ outcome, tabs: tabNames(await view.layout()) }, { outcome: { ok: true, target: '#/pane/w2:p3' }, tabs: ['1', '1::1', 'tests'] });
});

// A session's id goes to a shell as typed: one that is no id — a record written over by hand — opens no copy at all
test('duplicateTab_Should_OpenNothing_When_SessionIdIsNoId', async () => {
  const herdr = tabsHerdr({
    opened: [{ tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'checkout fix', agent_status: 'idle' }],
    panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101 }],
  });
  const view = viewOf({
    herdr: herdr.run,
    records: [{ ...runningRecord, sessionId: `${running} & exit` }],
    refreshMs: 60_000,
    claudeCommand: 'claude-fast',
    codexCommand: 'codex-yolo',
  });

  assert.deepEqual({ outcome: await view.carryOut('duplicateTab', { tab: 'w2:t1' }), changes: herdr.changes }, { outcome: { ok: false, error: 'failed' }, changes: [] });
});

// Its workspace closed meanwhile — or the session never ran in herdr — it gets its workspace again, named as before or
// after its folder
test('reopen_Should_OpenWorkspaceAgain_When_ItIsGone', async () => {
  const neverSeen = '0e5e2a10-1111-4222-8333-944455556607';
  const herdr = tabsHerdr();
  const sessions = sessionsOf({ id: closed, cwd: 'D:/dev/billing' }, { id: neverSeen, cwd: 'D:/dev/reports' });
  const view = await viewWithHistory(herdr, { [closed]: { workspace: 'billing' } }, [], { sessions });

  const outcomes = [await view.carryOut('reopenSession', { session: closed }), await view.carryOut('reopenSession', { session: neverSeen })];

  assert.deepEqual({ outcomes, changes: herdr.changes }, {
    outcomes: [{ ok: true, target: `#/${closed}` }, { ok: true, target: `#/${neverSeen}` }],
    changes: [
      'workspace create --label billing --cwd D:/dev/billing',
      `pane send-text w5:p1 claude-fast --resume ${closed}`,
      'pane send-keys w5:p1 enter',
      'workspace create --label reports --cwd D:/dev/reports',
      `pane send-text w5:p1 claude-fast --resume ${neverSeen}`,
      'pane send-keys w5:p1 enter',
    ],
  });
});

// A workspace opened from the page: its name on one line, in a folder that is there — with a shell, or Claude Code
// started in it — and the page goes to its first pane; a name of nothing or a folder that is not there opens nothing
test('createWorkspace_Should_OpenWorkspaceInFolder_And_StartClaudeOnRequest', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr, 'claude-fast');
  const folder = tempDir('ccw-new-workspace-');

  const outcomes = [
    await view.carryOut('createWorkspace', { label: '  billing\n api ', folder, start: 'claude', create: false }),
    await view.carryOut('createWorkspace', { label: 'notes', folder, start: 'shell', create: false }),
    await view.carryOut('createWorkspace', { label: 'gone', folder: join(folder, 'missing'), start: 'shell', create: false }),
    await view.carryOut('createWorkspace', { label: '  ', folder, start: 'shell', create: false }),
  ];

  assert.deepEqual(
    { outcomes, changes: herdr.changes },
    {
      outcomes: [{ ok: true, target: '#/pane/w5:p1' }, { ok: true, target: '#/pane/w5:p1' }, { ok: false, error: 'no-folder' }, { ok: false, error: 'empty' }],
      changes: [`workspace create --label billing api --cwd ${folder}`, 'pane send-text w5:p1 claude-fast', 'pane send-keys w5:p1 enter', `workspace create --label notes --cwd ${folder}`],
    },
  );
});

// A folder that is not there is made when asked — the folders above it too — and the workspace opens in it; one that
// cannot be made — a file is in its place — opens nothing, nor does one told without where it is
test('createWorkspace_Should_MakeFolderThatIsNotThere_WhenAsked', async () => {
  const herdr = tabsHerdr();
  const view = await tabsView(herdr, 'claude-fast');
  const root = tempDir('ccw-new-folder-');
  const fresh = join(root, 'agents', 'max');
  await writeFile(join(root, 'notes.txt'), 'x');

  const outcomes = [];
  for (const folder of [fresh, join(root, 'notes.txt', 'inner'), join('agents', 'max')]) outcomes.push(await view.carryOut('createWorkspace', { label: 'max', folder, start: 'shell', create: true }));

  assert.deepEqual(
    { outcomes, made: await stat(fresh).then((found) => found.isDirectory(), () => false), changes: herdr.changes },
    { outcomes: [{ ok: true, target: '#/pane/w5:p1' }, { ok: false, error: 'not-created' }, { ok: false, error: 'no-folder' }], made: true, changes: [`workspace create --label max --cwd ${fresh}`] },
  );
});

test('A look for the pane a thread was last seen in skips the Codex inventory while a prompt to it still detects an external thread', async () => {
  let scans = 0;
  const view = viewOf({
    herdr: fakeHerdr(),
    codexThreads: async () => {
      scans++;
      return [{ id: 'outside', cwd: '/shop', name: 'Orders', activeAt: 100 }];
    },
    refreshMs: 3000,
  });

  assert.equal(await view.seenIn('outside'), undefined);
  assert.equal(scans, 0);
  assert.deepEqual(await placeOf(view, 'outside'), { kind: 'outside-herdr', status: 'idle' });
});

// A pane with Codex runs the Codex thread open in its folder: herdr shows it as that session — its feed, not a
// terminal — the session goes into the pane's workspace, and the composer finds it there, at work or not; a thread
// Codex has open outside herdr is elsewhere, one it has not, nowhere
test('herdrView_Should_ShowCodexPaneAsItsThread_AndTellWhereCodexSessionRuns', async () => {
  const decompile = '01a13a06-5376-7481-9aa7-ec19297d2f7c';
  const outside = '01a13a0c-abb5-7b01-9fd2-27db36461cc1';
  const herdr = fakeHerdr({
    workspaces: [{ workspace_id: 'w4', label: 'maptool', active_tab_id: 'w4:t1' }],
    tabs: [{ tab_id: 'w4:t1', workspace_id: 'w4', number: 1, label: 'game', agent_status: 'working' }],
    panes: [{ pane_id: 'w4:p1', workspace_id: 'w4', tab_id: 'w4:t1', cwd: 'D:/gits/maptool', agent: 'codex', agent_status: 'working', terminal_title_stripped: 'Redraw the old map | maptool', state_change_seq: 9, pid: 301 }],
  });
  const codex = [
    { id: decompile, cwd: 'D:/gits/maptool', name: 'Redraw the old map', activeAt: 2 },
    { id: outside, cwd: 'D:/gits/other', name: undefined, activeAt: 1 },
  ];
  const view = viewOf({ herdr, codexThreads: async () => codex });

  const layout = await view.layout();
  assert.deepEqual(
    {
      session: layout.workspaces[0]?.tabs[0]?.panes[0]?.session,
      workspaces: await view.workspacesOf([{ id: decompile, cwd: 'D:/gits/maptool' }]),
      places: [await placeOf(view, decompile), await placeOf(view, outside), await placeOf(view, '01a13a19-7468-7bc1-ae3c-7dcdcbdb008d')],
    },
    {
      session: decompile,
      workspaces: { herdr: true, sessions: { [decompile]: 'maptool' }, icons: {} },
      places: [{ kind: 'pane', session: decompile, agent: 'codex', pane: 'w4:p1', status: 'busy' }, { kind: 'outside-herdr', status: 'idle' }, { kind: 'offline' }],
    },
  );
});

/** A thread of Codex's, and its side conversation. */
const [garden, tomato] = ['01a292aa-45b0-73c3-a69b-ba3e41adc40a', '01a292ae-3e02-7252-9e03-e31e82094a06'];
/** A viewer over a pane with the thread, the side conversation open beside it: the keys go there, and the terminal's title names it. */
const viewOfGarden = (/** @type {Partial<Parameters<typeof viewOf>[0]>} */ parts) =>
  viewOf({
    herdr: fakeHerdr({
      workspaces: [{ workspace_id: 'w4', label: 'garden', active_tab_id: 'w4:t1' }],
      tabs: [{ tab_id: 'w4:t1', workspace_id: 'w4', number: 1, label: '1', agent_status: 'idle' }],
      panes: [{ pane_id: 'w4:p1', workspace_id: 'w4', tab_id: 'w4:t1', cwd: 'D:/dev/garden', agent: 'codex', agent_status: 'idle', terminal_title_stripped: 'Answer tomato colour | garden', state_change_seq: 9, pid: 301 }],
    }),
    codexThreads: async () => [
      { id: garden, cwd: 'D:/dev/garden', name: undefined, activeAt: 2 },
      { id: tomato, cwd: 'D:/dev/garden', name: 'Answer tomato colour', activeAt: 3, side: garden },
    ],
    ...parts,
  });

// A side conversation Codex holds open — its /btw — runs in the pane of the thread it forks: the pane shows that thread,
// telling the side conversation beside it, and the side conversation is written to in that pane's right column
test('herdrView_Should_ShowSideConversationBesideItsThread_InThePanesRightColumn', async () => {
  const view = viewOfGarden({});

  const pane = (await view.layout()).workspaces[0]?.tabs[0]?.panes[0];
  assert.deepEqual(
    { session: pane?.session, side: pane?.side, places: [await placeOf(view, garden), await placeOf(view, tomato)] },
    {
      session: garden,
      side: tomato,
      places: [
        { kind: 'pane', session: garden, agent: 'codex', pane: 'w4:p1', status: 'idle', side: tomato },
        { kind: 'pane', session: tomato, agent: 'codex', pane: 'w4:p1', status: 'idle', column: 'side' },
      ],
    },
  );
});

// Closed by the viewer in its terminal, it is gone as pages look next: they share a look at herdr for a while, and one from before
// would have the thread's page offer to go to it
test('A side conversation that the viewer closed is not told open to the next page that asks', async () => {
  const open = [
    { id: garden, cwd: 'D:/dev/garden', name: undefined, activeAt: 2 },
    { id: tomato, cwd: 'D:/dev/garden', name: 'Answer tomato colour', activeAt: 3, side: garden },
  ];
  const view = viewOfGarden({ codexThreads: async () => [...open], refreshMs: 60_000 });
  const side = async () => (await view.layout()).workspaces[0]?.tabs[0]?.panes[0]?.side;
  const before = await side();

  await view.changedBy(async () => void open.pop());

  assert.deepEqual([before, await side()], [tomato, undefined]);
});

// An agy pane shows the conversation agy streams there — its run in the pane's folder — remembered in its workspace;
// before its first message, its run by the run's own id, which no tab's history keeps: agy makes the conversation the
// tab goes on with. agy tells where it runs a conversation: in that pane, elsewhere — a program's run — or nowhere. With a
// command that starts agy, the page is told a new tab may start it
test('herdrView_Should_ShowAgyPaneAsItsConversation_AndTellWhereAgyRunsIt', async () => {
  const filter = 'c2da1db1-1271-4baa-aac2-0f4026b2453a';
  const printed = '9342f993-b892-4839-845d-ce2d261b092e';
  const herdr = fakeHerdr({
    workspaces: [{ workspace_id: 'w5', label: 'shop', active_tab_id: 'w5:t1' }],
    tabs: [
      { tab_id: 'w5:t1', workspace_id: 'w5', number: 1, label: 'filters', agent_status: 'working' },
      { tab_id: 'w5:t2', workspace_id: 'w5', number: 2, label: 'maps', agent_status: 'idle' },
    ],
    panes: [
      { pane_id: 'w5:p1', workspace_id: 'w5', tab_id: 'w5:t1', cwd: 'D:/dev/shop', agent: 'agy', agent_status: 'working', terminal_title_stripped: 'agy', state_change_seq: 4, pid: 101 },
      { pane_id: 'w5:p2', workspace_id: 'w5', tab_id: 'w5:t2', cwd: 'D:/dev/maps', agent: 'agy', agent_status: 'idle', terminal_title_stripped: 'agy', state_change_seq: 2, pid: 103 },
    ],
  });
  /** @type {import('../server/agy-live.js').AgyRun} */
  const fresh = { serverPid: 103, folder: 'D:\\dev\\maps', conversation: undefined, print: false, ended: false, startedAt: 3000 };
  const agy = [
    { serverPid: 101, folder: 'D:\\dev\\shop', conversation: filter, print: false, ended: false, startedAt: 1000 },
    { serverPid: 102, folder: 'D:\\dev\\notes', conversation: printed, print: true, ended: false, startedAt: 2000 },
    fresh,
  ];
  const view = viewOf({ herdr, agyRuns: async () => agy, agyCommand: 'agy' });

  const layout = await view.layout();
  assert.deepEqual(
    {
      agy: layout.agy,
      sessions: layout.workspaces[0]?.tabs.map((tab) => tab.panes[0]?.session),
      workspaces: await view.workspacesOf([{ id: filter, cwd: 'D:/dev/shop' }]),
      kept: Object.keys(await view.history()),
      places: [await placeOf(view, filter), await placeOf(view, agyStartedId(fresh)), await placeOf(view, printed), await placeOf(view, '0569c158-6d1a-409e-9a15-6e92eaf4c4a1')],
    },
    {
      agy: true,
      sessions: [filter, agyStartedId(fresh)],
      workspaces: { herdr: true, sessions: { [filter]: 'shop' }, icons: {} },
      kept: [filter],
      places: [
        { kind: 'pane', session: filter, agent: 'agy', pane: 'w5:p1', status: 'busy' },
        { kind: 'pane', session: agyStartedId(fresh), agent: 'agy', pane: 'w5:p2', status: 'idle' },
        { kind: 'outside-herdr', status: 'idle' },
        { kind: 'offline' },
      ],
    },
  );
});

// Two agy panes in one folder: each shows the conversation of the agy run whose process herdr tells in it — the run's
// process as agy's log tells it — and the composer types into the pane of each
test('herdrView_Should_TellAgyPanesOfOneFolderApart_ByTheirProcesses', async () => {
  const filter = 'c2da1db1-1271-4baa-aac2-0f4026b2453a';
  const sort = '9342f993-b892-4839-845d-ce2d261b092e';
  const herdr = fakeHerdr({
    workspaces: [{ workspace_id: 'w5', label: 'shop', active_tab_id: 'w5:t1' }],
    tabs: [
      { tab_id: 'w5:t1', workspace_id: 'w5', number: 1, label: 'filters', agent_status: 'idle' },
      { tab_id: 'w5:t2', workspace_id: 'w5', number: 2, label: 'sort', agent_status: 'working' },
    ],
    panes: [
      { pane_id: 'w5:p1', workspace_id: 'w5', tab_id: 'w5:t1', cwd: 'D:/dev/shop', agent: 'agy', agent_status: 'idle', pid: 104, state_change_seq: 2 },
      { pane_id: 'w5:p2', workspace_id: 'w5', tab_id: 'w5:t2', cwd: 'D:/dev/shop', agent: 'agy', agent_status: 'working', pid: 101, state_change_seq: 4 },
    ],
  });
  const agy = [
    { serverPid: 101, folder: 'D:\\dev\\shop', conversation: sort, print: false, ended: false, startedAt: 1000 },
    { serverPid: 104, folder: 'D:\\dev\\shop', conversation: filter, print: false, ended: false, startedAt: 4000 },
  ];
  const view = viewOf({ herdr, agyRuns: async () => agy, agyCommand: 'agy' });

  const layout = await view.layout();
  assert.deepEqual(
    { sessions: layout.workspaces[0]?.tabs.map((tab) => tab.panes[0]?.session), places: [await placeOf(view, filter), await placeOf(view, sort)] },
    { sessions: [filter, sort], places: [{ kind: 'pane', session: filter, agent: 'agy', pane: 'w5:p1', status: 'idle' }, { kind: 'pane', session: sort, agent: 'agy', pane: 'w5:p2', status: 'busy' }] },
  );
});

// /resume has the same process go on with another conversation. agy's logs are read again only after a while: what is to be typed
// does not wait for that
test('An agy conversation gone on with in another tab is found there at once', async () => {
  const [beans, apples] = ['c2da1db1-1271-4baa-aac2-0f4026b2453a', '9342f993-b892-4839-845d-ce2d261b092e'];
  const home = tempDir('ccw-agy-resumed-');
  await mkdir(join(home, 'log'));
  /** @param {number} pid @param {string} at @param {readonly string[]} conversations */
  const writeLog = (pid, at, conversations) => {
    const started = [`I1110 08:19:17.602285 82 server.go:2312] Starting language server process with pid ${pid}`, 'I1110 08:19:17.693459 1 server.go:313] Creating CLI server backend: product=antigravity workspaceDirs=[D:\\dev\\garden] appDataDir=x'];
    return writeFile(join(home, 'log', `cli-20261110_${at}.log`), [...started, ...conversations.map((id) => `I1110 08:19:26 1126 conversation_manager.go:1107] Streaming conversation ${id}`)].join('\n'));
  };
  await Promise.all([writeLog(101, '081917', [beans]), writeLog(102, '082040', [apples])]);
  const processes = createAgyProcesses({ home, agyOnes: (pids) => new Set(pids) });
  const herdr = fakeHerdr({
    workspaces: [{ workspace_id: 'w5', label: 'garden', active_tab_id: 'w5:t1' }],
    tabs: [1, 2].map((number) => ({ tab_id: `w5:t${number}`, workspace_id: 'w5', number, label: String(number), agent_status: 'idle' })),
    panes: [1, 2].map((number) => ({ pane_id: `w5:p${number}`, workspace_id: 'w5', tab_id: `w5:t${number}`, cwd: 'D:/dev/garden', agent: 'agy', agent_status: 'idle', pid: 100 + number, state_change_seq: 2 })),
  });
  const view = viewOf({ herdr, agyRuns: processes.open, agyRunsNow: processes.openNow, agyCommand: 'agy' });
  const panes = async () => Promise.all([beans, apples].map(async (id) => paneOf(await placeOf(view, id))));
  const paneOf = (/** @type {Awaited<ReturnType<typeof placeOf>>} */ place) => (place.kind === 'pane' ? place.pane : place.kind);

  const before = await panes();
  await Promise.all([writeLog(101, '081917', [beans, apples]), writeLog(102, '082040', [apples, beans])]);

  assert.deepEqual([before, await panes()], [['w5:p1', 'w5:p2'], ['w5:p2', 'w5:p1']]);
});

// agy writes its log a moment after it started: till then the one run known in the folder may be another's, in a terminal
// herdr has nothing to do with — what is written to its conversation is not for the pane
test('An agy pane whose own run is not known yet is not given another run of its folder', async () => {
  const beans = 'c2da1db1-1271-4baa-aac2-0f4026b2453a';
  const apples = '9342f993-b892-4839-845d-ce2d261b092e';
  const herdr = fakeHerdr({
    workspaces: [{ workspace_id: 'w5', label: 'garden', active_tab_id: 'w5:t1' }],
    tabs: [{ tab_id: 'w5:t1', workspace_id: 'w5', number: 1, label: 'apples', agent_status: 'idle' }],
    panes: [{ pane_id: 'w5:p1', workspace_id: 'w5', tab_id: 'w5:t1', cwd: 'D:/dev/garden', agent: 'agy', agent_status: 'idle', pid: 102, state_change_seq: 2 }],
  });
  const runs = [{ serverPid: 999, folder: 'D:\\dev\\garden', conversation: beans, print: false, ended: false, startedAt: 1000 }];
  const view = viewOf({ herdr, agyRuns: async () => runs, agyCommand: 'agy' });

  const before = await placeOf(view, beans);
  runs.push({ serverPid: 102, folder: 'D:\\dev\\garden', conversation: apples, print: false, ended: false, startedAt: 2000 });

  assert.deepEqual([before, await placeOf(view, apples), await placeOf(view, beans)], [
    { kind: 'outside-herdr', status: 'idle' },
    { kind: 'pane', session: apples, agent: 'agy', pane: 'w5:p1', status: 'idle' },
    { kind: 'outside-herdr', status: 'idle' },
  ]);
});

// The program herdr tells in an agy pane, when it is agy, vouches for its process: agy just started is agy's at once,
// not once the system's slow list of processes says so; another program in the pane — the shell agy was typed in —
// vouches for nothing. Nor does what herdr told before: the process may be another's by now
test('herdrView_Should_VouchForTheAgyProcessHerdrTellsInAnAgyPane', async (t) => {
  const herdr = fakeHerdr({
    workspaces: [{ workspace_id: 'w5', label: 'shop', active_tab_id: 'w5:t1' }],
    tabs: [
      { tab_id: 'w5:t1', workspace_id: 'w5', number: 1, label: 'filters', agent_status: 'idle' },
      { tab_id: 'w5:t2', workspace_id: 'w5', number: 2, label: 'maps', agent_status: 'idle' },
    ],
    panes: [
      { pane_id: 'w5:p1', workspace_id: 'w5', tab_id: 'w5:t1', cwd: 'D:/dev/shop', agent: 'agy', agent_status: 'idle', pid: 104, argv: ['agy.exe', '--dangerously-skip-permissions'], state_change_seq: 2 },
      { pane_id: 'w5:p2', workspace_id: 'w5', tab_id: 'w5:t2', cwd: 'D:/dev/maps', agent: 'agy', agent_status: 'idle', pid: 105, argv: ['pwsh.exe', '-NoLogo'], state_change_seq: 2 },
    ],
  });
  /** @type {number[][]} */
  const vouched = [];
  const agy = [{ serverPid: 104, folder: 'D:\\dev\\shop', conversation: undefined, print: false, ended: false, startedAt: 4000 }];
  const view = viewOf({ herdr, agyRuns: async () => agy, agyCommand: 'agy', agySeen: (pids) => void vouched.push([...pids]) });

  await view.layout();
  await view.layout();

  assert.deepEqual(vouched.flat(), [104]);
});

// agy titles no terminal: what its pane's title holds is its shell's — a program's path. An agy pane is titled by the
// conversation it runs, as the sessions list names it; before its first message, or one the list does not name yet, it
// has no title — its tab's name shows. Claude Code's and Codex's panes keep the titles they give their terminals
test('herdrView_Should_TitleAgyPanesByTheirConversations_NotByTheirShells', async () => {
  const filter = 'c2da1db1-1271-4baa-aac2-0f4026b2453a';
  const herdr = fakeHerdr({
    workspaces: [{ workspace_id: 'w5', label: 'shop', active_tab_id: 'w5:t1' }],
    tabs: [
      { tab_id: 'w5:t1', workspace_id: 'w5', number: 1, label: 'filters', agent_status: 'idle' },
      { tab_id: 'w5:t2', workspace_id: 'w5', number: 2, label: 'maps', agent_status: 'idle' },
      { tab_id: 'w5:t3', workspace_id: 'w5', number: 3, label: 'trips', agent_status: 'idle' },
    ],
    panes: [
      { pane_id: 'w5:p1', workspace_id: 'w5', tab_id: 'w5:t1', cwd: 'D:/dev/shop', agent: 'agy', agent_status: 'idle', terminal_title_stripped: 'C:\\WINDOWS\\system32\\cmd.exe', state_change_seq: 2 },
      { pane_id: 'w5:p2', workspace_id: 'w5', tab_id: 'w5:t2', cwd: 'D:/dev/maps', agent: 'agy', agent_status: 'idle', terminal_title_stripped: 'C:\\WINDOWS\\system32\\cmd.exe', state_change_seq: 2 },
      { pane_id: 'w2:p1', workspace_id: 'w5', tab_id: 'w5:t3', cwd: 'D:\\trip_plans', agent: 'claude', agent_status: 'idle', terminal_title_stripped: 'Plan the trip', pid: 101, state_change_seq: 2 },
    ],
  });
  /** @type {import('../server/agy-live.js').AgyRun[]} */
  const agy = [
    { serverPid: 104, folder: 'D:\\dev\\shop', conversation: filter, print: false, ended: false, startedAt: 4000 },
    { serverPid: 105, folder: 'D:\\dev\\maps', conversation: undefined, print: false, ended: false, startedAt: 5000 },
  ];
  const sessions = sessionsOf({ id: filter, title: 'Add the price filter' }, { id: running, title: 'Plan the trip to Tbilisi' });
  const view = viewOf({ herdr, records: [runningRecord], agyRuns: async () => agy, agyCommand: 'agy', sessions });

  const layout = await view.layout();
  assert.deepEqual(
    layout.workspaces[0]?.tabs.map((tab) => tab.panes[0]?.title),
    ['Add the price filter', undefined, 'Plan the trip'],
  );
});

/**
 * herdr with trip_plans, its one pane's agent done at this count of its changes; a view of it keeping its hidden panes
 * in the folder.
 * @param {string} folder
 * @param {FakePane} pane
 */
function hidingView(folder, pane) {
  const herdr = fakeHerdr({ workspaces: tripPlans.workspaces, tabs: [{ tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'search', agent_status: 'done' }], panes: [pane] });
  return viewOf({ herdr, dir: folder });
}

/**
 * herdr with web and web-review — both their tabs in D:\web — and notes, in D:\notes; a view of it keeping its hidden
 * workspaces in the folder.
 * @param {string} folder
 */
function workspacesView(folder) {
  const herdr = fakeHerdr({
    workspaces: [
      { workspace_id: 'w2', label: 'web' },
      { workspace_id: 'w3', label: 'notes' },
      { workspace_id: 'w4', label: 'web-review' },
    ],
    tabs: [
      { tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'checkout', agent_status: 'idle' },
      { tab_id: 'w3:t1', workspace_id: 'w3', number: 1, label: '1', agent_status: 'idle' },
      { tab_id: 'w4:t1', workspace_id: 'w4', number: 1, label: 'review', agent_status: 'idle' },
    ],
    panes: [
      { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:\\web' },
      { pane_id: 'w3:p1', workspace_id: 'w3', tab_id: 'w3:t1', cwd: 'D:\\notes' },
      { pane_id: 'w4:p1', workspace_id: 'w4', tab_id: 'w4:t1', cwd: 'D:\\web' },
    ],
  });
  return viewOf({ herdr, dir: folder });
}

/** @param {import('../public/model/herdr.js').HerdrLayout} layout */
const hiddenWorkspaces = (layout) => layout.workspaces.filter((workspace) => workspace.hidden === true).map((workspace) => workspace.label);

// A workspace hidden from the page's list is hidden alone — another open in its folder stays listed — and stays hidden,
// for the viewer started again too: it is kept by its id, which herdr keeps over its restarts — until it is shown again;
// a workspace herdr does not have is neither hidden nor shown
test('hideWorkspace_Should_HideThatWorkspaceAlone_UntilShownAgain', async () => {
  const folder = tempDir('ccw-hidden-workspaces-');
  const view = workspacesView(folder);

  const outcomes = [await view.carryOut('hideWorkspace', { workspace: 'w2' }), await view.carryOut('hideWorkspace', { workspace: 'w9' })];
  const hidden = hiddenWorkspaces(await view.layout());
  const again = workspacesView(folder);
  const afterRestart = hiddenWorkspaces(await again.layout());
  const showing = [await again.carryOut('showWorkspace', { workspace: 'w2' }), await again.carryOut('showWorkspace', { workspace: 'w9' })];
  const shown = hiddenWorkspaces(await again.layout());

  const oneOfTwo = [{ ok: true }, { ok: false, error: 'failed' }];
  assert.deepEqual({ outcomes, hidden, afterRestart, showing, shown }, { outcomes: oneOfTwo, hidden: ['web'], afterRestart: ['web'], showing: oneOfTwo, shown: [] });
});

/**
 * herdr with garden — its tabs seeds and pruning — and recipes; a tab moved to recipes is there under a new id, w3:t2,
 * as herdr gives it one. A view of it keeps the tabs whose lamps are off in a folder; started again, the next one reads
 * them there.
 */
function gardenWithLamps(dir = tempDir('ccw-unlit-')) {
  const tabs = [
    { tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'seeds', agent_status: 'working' },
    { tab_id: 'w2:t2', workspace_id: 'w2', number: 2, label: 'pruning', agent_status: 'idle' },
  ];
  const panes = [
    { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/dev/garden' },
    { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t2', cwd: 'D:/dev/garden' },
  ];
  const shown = fakeHerdr({ workspaces: [{ workspace_id: 'w2', label: 'garden' }, { workspace_id: 'w3', label: 'recipes' }], tabs, panes });
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const herdr = async (args) => {
    if (args[0] !== 'pane' || args[1] !== 'move') return shown(args);
    tabs.splice(0, 1, { tab_id: 'w3:t2', workspace_id: 'w3', number: 2, label: 'seeds', agent_status: 'working' });
    panes.splice(0, 1, { pane_id: 'w3:p2', workspace_id: 'w3', tab_id: 'w3:t2', cwd: 'D:/dev/garden' });
    return { ok: true, json: { result: { type: 'pane_moved', move_result: { changed: true, created_tab: { tab_id: 'w3:t2' }, pane: { pane_id: 'w3:p2' } } } }, text: '' };
  };
  return () => viewOf({ herdr, dir, refreshMs: 60_000 });
}

/** @param {import('../public/model/herdr.js').HerdrLayout} layout */
const unlitTabs = (layout) => layout.workspaces.flatMap((workspace) => workspace.tabs.filter((tab) => tab.lamps === 'off').map((tab) => `${workspace.label}/${tab.label}`));

// A tab's lamps turned off are off for that tab alone, at once and for the viewer started again — kept by the tab's id,
// which herdr keeps over its restarts and gives no other tab — until turned on again; a tab herdr does not have is refused
test('setTabLamps_Should_TurnThatTabsLampsOff_UntilTurnedOnAgain', async () => {
  const startViewer = gardenWithLamps();
  const view = startViewer();
  await view.layout();

  const outcomes = [await view.carryOut('setTabLamps', { tab: 'w2:t1', lamps: 'off' }), await view.carryOut('setTabLamps', { tab: 'w2:t9', lamps: 'off' })];
  const off = unlitTabs(await view.layout());
  const again = startViewer();
  const afterRestart = unlitTabs(await again.layout());
  const turningOn = await again.carryOut('setTabLamps', { tab: 'w2:t1', lamps: 'on' });
  const on = unlitTabs(await again.layout());

  assert.deepEqual({ outcomes, off, afterRestart, turningOn, on }, { outcomes: [{ ok: true }, { ok: false, error: 'failed' }], off: ['garden/seeds'], afterRestart: ['garden/seeds'], turningOn: { ok: true }, on: [] });
});

// A tab whose lamps are off keeps them off in the workspace it is dragged to, where herdr gives it a new id; one with
// them on keeps them on
test('moveTabToWorkspace_Should_KeepTabsLampsAsTheyWere', async () => {
  /** @param {'on' | 'off'} lamps */
  const movedWith = async (lamps) => {
    const view = gardenWithLamps()();
    await view.carryOut('setTabLamps', { tab: 'w2:t1', lamps });
    const moved = await view.carryOut('moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w3' });
    return { moved: moved.ok, unlit: unlitTabs(await view.layout()) };
  };

  assert.deepEqual([await movedWith('off'), await movedWith('on')], [{ moved: true, unlit: ['recipes/seeds'] }, { moved: true, unlit: [] }]);
});

test('A tab taken to another workspace was opened when it was, under the id herdr gives it there', async () => {
  const dir = tempDir('ccw-moved-');
  await stateIn(dir).lastOpened.set('w2:t1', 5);

  await gardenWithLamps(dir)().carryOut('moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w3' });

  assert.equal(await stateIn(dir).lastOpened.get('w3:t2'), 5);
});

// The lamps are noted after the first pane has moved, and a failure there would leave the others behind.
test('A tab goes to another workspace with all its panes, though its lamps cannot be kept off there', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const folder = tempDir('ccw-unlit-tabs-');
  const shown = fakeHerdr({
    workspaces: [{ workspace_id: 'w2', label: 'garden' }, { workspace_id: 'w3', label: 'recipes' }],
    tabs: [{ tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'seeds', agent_status: 'idle' }],
    panes: ['w2:p1', 'w2:p2'].map((id) => ({ pane_id: id, workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/dev/garden' })),
  });
  let there = 0;
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const herdr = async (args) => {
    if (args[1] !== 'move') return shown(args);
    there += 1;
    return { ok: true, json: { result: { type: 'pane_moved', move_result: { created_tab: there === 1 ? { tab_id: 'w3:t2' } : null, pane: { pane_id: `w3:p${there}` } } } }, text: '' };
  };
  const view = viewOf({ herdr, dir: folder, refreshMs: 60_000 });
  await view.carryOut('setTabLamps', { tab: 'w2:t1', lamps: 'off' });
  await view.layout();
  lockForReading(t, folder);

  assert.deepEqual(await view.carryOut('moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w3' }), { ok: true, panes: [{ from: 'w2:p1', to: 'w3:p1' }, { from: 'w2:p2', to: 'w3:p2' }] });
});

/** @param {import('../public/model/herdr.js').HerdrLayout} layout */
const hiddenPanes = (layout) => layout.workspaces.flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes.filter((pane) => pane.hidden === true).map((pane) => pane.id)));

// A session idle in its pane, hidden from the page, stays hidden — for the viewer started again too — until its agent
// changes state: once it works, it shows again, and stays shown once it is done; a pane herdr does not have is not hidden
test('hidePane_Should_HidePaneUntilItsAgentChangesState', async () => {
  const folder = tempDir('ccw-hidden-');
  /** @type {FakePane} */
  const pane = { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:\trip_plans', agent: 'claude', agent_status: 'done', state_change_seq: 50 };
  const view = hidingView(folder, pane);

  const outcomes = [await view.carryOut('hidePane', { pane: 'w2:p1' }), await view.carryOut('hidePane', { pane: 'w9:p1' })];
  const hidden = hiddenPanes(await view.layout());
  const afterRestart = hiddenPanes(await hidingView(folder, pane).layout());
  Object.assign(pane, { agent_status: 'working', state_change_seq: 51 });
  const working = hiddenPanes(await view.layout());
  Object.assign(pane, { agent_status: 'done', state_change_seq: 52 });
  const doneAgain = hiddenPanes(await view.layout());

  assert.deepEqual(
    { outcomes, hidden, afterRestart, working, doneAgain },
    { outcomes: [{ ok: true }, { ok: false, error: 'failed' }], hidden: ['w2:p1'], afterRestart: ['w2:p1'], working: [], doneAgain: [] },
  );
});

// The sessions hidden are shown again at the page's asking, before their agents change state
test('showHidden_Should_ShowEveryHiddenPaneAgain', async () => {
  const folder = tempDir('ccw-hidden-');
  const view = hidingView(folder, { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:\trip_plans', agent: 'claude', agent_status: 'idle', state_change_seq: 7 });
  await view.carryOut('hidePane', { pane: 'w2:p1' });

  const outcome = await view.carryOut('showHiddenPanes', {});

  assert.deepEqual({ outcome, hidden: hiddenPanes(await view.layout()) }, { outcome: { ok: true }, hidden: [] });
});

// herdr that tells no count of an agent's changes: its pane hidden while idle shows again once its agent works
test('hidePane_Should_ShowPaneAgainOnceItsAgentWorks_When_HerdrTellsNoCount', async () => {
  const folder = tempDir('ccw-hidden-');
  /** @type {FakePane} */
  const pane = { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:\trip_plans', agent: 'claude', agent_status: 'idle' };
  const view = hidingView(folder, pane);
  await view.carryOut('hidePane', { pane: 'w2:p1' });

  const idle = hiddenPanes(await view.layout());
  pane.agent_status = 'working';
  const working = hiddenPanes(await view.layout());

  assert.deepEqual({ idle, working }, { idle: ['w2:p1'], working: [] });
});

// A session restarted plainly resumes in its tab with no variables set ahead of it, those given or not
test('restart_Should_ResumeSessionWithNoVariables_When_RestartedPlainly', async () => {
  const herdr = tabsHerdr({ panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101 }] });
  const env = [{ name: 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP', value: '1' }];
  const view = viewOf({ herdr: herdr.run, records: [runningRecord], claudeCommand: 'my-claude', restart: { env, shell: 'powershell', endProcess: async () => true } });

  const outcome = await view.carryOut('restartSession', { session: running, variables: 'none', launcher: 'as-it-ran' });

  assert.deepEqual({ outcome, typed: herdr.changes.filter((change) => change.startsWith('pane send-text')) }, { outcome: { ok: true }, typed: [`pane send-text w2:p1 my-claude --resume ${running}`] });
});

// A session restarted in the other launcher than it ran in — through GPT from ordinary Claude Code, in ordinary Claude
// Code from GPT, asked for no GPT model there — runs in it from then on: the history tells so at once, while its last
// answer is still the other one's; a restart as it ran starts it there; the history goes on telling so once the session
// has answered there, and otherwise once it has answered otherwise: its model changed in the terminal
test('restart_Should_ResumeSessionInLauncherAsked_AndKeepItThere_BeforeAndAfterItAnswers', async () => {
  /** @type {readonly (readonly [string, 'claude' | 'claude-gpt', string])[]} — the model it answered with, the launcher asked, the model it answers with there */
  const switches = [
    ['gpt-6-sol', 'claude', 'claude-opus-5-5'],
    ['claude-opus-5-5', 'claude-gpt', 'gpt-6-sol'],
  ];
  const seen = [];
  for (const [before, launcher, after] of switches) {
    const herdr = tabsHerdr({ panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101 }] });
    let answer = { model: before, at: Date.now() - 60_000 };
    const view = viewOf({
      herdr: herdr.run,
      records: [runningRecord],
      claudeCommand: 'claude-normal',
      claudeGptCommand: 'claude-via-gpt',
      claudeModelOf: async () => answer,
      restart: { env: [], shell: 'posix', endProcess: async () => true },
    });
    const throughGpt = async () => (await view.history())[running]?.claudeGpt === true;

    const ranThroughGpt = await throughGpt();
    await view.carryOut('restartSession', { session: running, variables: 'none', launcher });
    const atOnce = await throughGpt();
    await view.carryOut('restartSession', { session: running, variables: 'none', launcher: 'as-it-ran' });
    answer = { model: after, at: Date.now() + 60_000 };
    const answered = await throughGpt();
    answer = { model: before, at: Date.now() + 120_000 };
    seen.push({ ranThroughGpt, atOnce, typed: herdr.changes.filter((change) => change.startsWith('pane send-text')), answered, answeredOtherwise: await throughGpt() });
  }

  assert.deepEqual(seen, [
    { ranThroughGpt: true, atOnce: false, typed: [`pane send-text w2:p1 claude-normal --resume ${running}`, `pane send-text w2:p1 claude-normal --resume ${running}`], answered: false, answeredOtherwise: true },
    { ranThroughGpt: false, atOnce: true, typed: [`pane send-text w2:p1 claude-via-gpt --resume ${running}`, `pane send-text w2:p1 claude-via-gpt --resume ${running}`], answered: true, answeredOtherwise: false },
  ]);
});

// Claude Code through GPT is started by a command of its own. A viewer given none cannot start a session there: asked to
// restart one through GPT — by a page opened before, or as the session ran — it leaves the session running
test('restart_Should_LeaveSessionRunning_When_ViewerCannotStartItThroughGpt', async () => {
  const herdr = tabsHerdr({ panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101 }] });
  /** @type {number[]} */
  const ended = [];
  const view = viewOf({ herdr: herdr.run, records: [runningRecord], claudeCommand: 'claude-normal', claudeModelOf: async () => ({ model: 'gpt-6-sol', at: 1 }), restart: { env: [], shell: 'posix', endProcess: async (pid) => (ended.push(pid), true) } });

  const outcomes = [await view.carryOut('restartSession', { session: running, variables: 'none', launcher: 'claude-gpt' }), await view.carryOut('restartSession', { session: running, variables: 'none', launcher: 'as-it-ran' })];

  assert.deepEqual({ outcomes, ended, typed: herdr.changes }, { outcomes: [{ ok: false, error: 'failed' }, { ok: false, error: 'failed' }], ended: [], typed: [] });
});

/**
 * A tab where Claude Code runs the session — or the agent told — until it is ended, and a view of it, asked anew each time.
 * @param {{ pane?: Partial<FakePane>, herdr?: (run: ReturnType<typeof fakeHerdr>) => ReturnType<typeof fakeHerdr> }} [tab] - herdr:
 *   changes what herdr answers
 * @param {Partial<ToldOfTabs> & { dir?: string }} [deps]
 */
function runningTab({ pane = {}, herdr: change = (run) => run } = {}, deps = {}) {
  const shellPid = 7;
  /** @type {FakePane} */
  const only = { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101, shell_pid: shellPid, ...pane };
  const panes = [only];
  const herdr = tabsHerdr({ panes });
  /** The processes ended, with the program told. @type {string[]} */
  const ended = [];
  /** @type {import('../server/herdr-view.js').Restarting} */
  const restart = {
    env: [],
    shell: 'posix',
    async endProcess(pid, program) {
      ended.push(program === undefined ? String(pid) : `${pid} ${program}`);
      only.pid = shellPid;
      return true;
    },
  };
  const view = viewOf({ herdr: change(herdr.run), records: [runningRecord], trust: { looks: 1, stepMs: 1 }, restart, ...deps });
  return { view, panes, ended, typed: () => herdr.changes.filter((one) => one.startsWith('pane send-text')), changes: herdr.changes };
}
/** A folder of what the viewer keeps, that has a session through GPT in the tab. @param {string} session */
function ranThroughGpt(session) {
  const folder = tempDir('ccw-through-gpt-');
  writeFileSync(join(folder, 'workspaces.json'), JSON.stringify({ [session]: { workspace: 'web', tab: '1', folder: 'D:/shop', earlierTabs: [], firstSeen: 1, lastSeen: 2, open: true, claudeGpt: true } }));
  return folder;
}
/** A Codex thread running in the tab's folder. */
const codexThread = { id: '01a13634-a2b7-7c90-ae35-9f11f984db97', cwd: 'D:/shop', name: undefined, activeAt: 1 };

// Codex is ended by its own program's name — on Windows npm's launcher is in front of it — and only when nothing else runs
// over the shell: what that is, nobody asked to end
test('restart_Should_EndCodexAlone_ByItsProgramsName', async () => {
  const deps = { codexThreads: async () => [codexThread] };
  const alone = runningTab({ pane: { agent: 'codex' } }, deps);
  const twoRunning = { ok: /** @type {const} */ (true), json: { result: { process_info: { shell_pid: 7, foreground_processes: [{ pid: 101 }, { pid: 102 }] } } }, text: '' };
  const beside = runningTab({ pane: { agent: 'codex' }, herdr: (run) => async (args) => (args[1] === 'process-info' ? twoRunning : run(args)) }, deps);

  const outcomes = [await alone.view.carryOut('restartSession', { session: codexThread.id, variables: 'given', launcher: 'as-it-ran' }), await beside.view.carryOut('restartSession', { session: codexThread.id, variables: 'given', launcher: 'as-it-ran' })];

  assert.deepEqual(
    { outcomes, ended: [alone.ended, beside.ended], typed: [alone.typed(), beside.typed()] },
    { outcomes: [{ ok: true }, { ok: false, error: 'failed' }], ended: [['101 codex'], []], typed: [[`pane send-text w2:p1 codex resume ${codexThread.id}`], []] },
  );
});

// A side conversation is one of its thread's Codex: to end that for it would end the thread's turn too
test('A side conversation is not quit or restarted by itself, nor is its thread for it', async () => {
  const side = { ...codexThread, id: '01a13634-c4d9-7a00-8b57-13f9e1d02b11', side: codexThread.id };
  const { view, ended, typed } = runningTab({ pane: { agent: 'codex' } }, { codexThreads: async () => [codexThread, side] });

  const outcomes = [await view.carryOut('exitSession', { session: side.id }), await view.carryOut('restartSession', { session: side.id, variables: 'none', launcher: 'as-it-ran' })];

  assert.deepEqual({ outcomes, ended, typed: typed() }, { outcomes: [{ ok: false, error: 'failed' }, { ok: false, error: 'failed' }], ended: [], typed: [] });
});

// The launcher of Codex may have the terminal a while after its Codex is gone: what starts it again is typed once the shell is back
test('restart_Should_WaitForTheShell_AfterCodexIsGone', async () => {
  let looks = 0;
  const { view, typed, ended } = runningTab(
    { pane: { agent: 'codex' }, herdr: (run) => async (args) => {
      const isLauncherThere = ended.length > 0 && args[1] === 'process-info' && ++looks <= 2;
      return isLauncherThere ? { ok: true, json: { result: { process_info: { shell_pid: 7, foreground_processes: [{ pid: 100 }] } } }, text: '' } : run(args);
    } },
    { codexThreads: async () => [codexThread] },
  );

  assert.deepEqual([await view.carryOut('restartSession', { session: codexThread.id, variables: 'none', launcher: 'as-it-ran' }), typed()], [{ ok: true }, [`pane send-text w2:p1 codex resume ${codexThread.id}`]]);
});

// A session's id is typed into a shell: one that is no id — a record nobody but Claude Code should write — is not, nor is the
// session told restarted when herdr took no keys
test('restart_Should_TypeNoIdThatIsNone_AndTellKeysRefused', async () => {
  const strange = 'x; rm -rf ~';
  const odd = runningTab({}, { readRecords: async () => [{ ...runningRecord, sessionId: strange }] });
  const refused = runningTab({ herdr: (run) => async (args) => (args[1]?.startsWith('send-') ? { ok: false, error: 'pane_not_found', missing: false } : run(args)) });

  const outcomes = [await odd.view.carryOut('restartSession', { session: strange, variables: 'given', launcher: 'as-it-ran' }), await refused.view.carryOut('restartSession', { session: running, variables: 'given', launcher: 'as-it-ran' })];

  assert.deepEqual({ outcomes, ended: odd.ended, typed: odd.typed() }, { outcomes: [{ ok: false, error: 'failed' }, { ok: false, error: 'failed' }], ended: [], typed: [] });
});

// Once a session is quit the page is told so at its next look, though pages share a look at herdr for a while
test('exit_Should_BeSeenAtTheNextLook', async () => {
  const { view, panes } = runningTab({}, { refreshMs: 60_000 });
  const session = async () => (await view.layout()).workspaces[0]?.tabs[0]?.panes[0]?.session;
  const before = await session();

  await view.carryOut('exitSession', { session: running });
  panes.splice(0, 1);

  assert.deepEqual([before, await session()], [running, undefined]);
});

// A phone and a computer restart the session at once: its Claude Code is started once — a second command would be typed into
// it as a prompt. One asked to start it another way meanwhile is refused
test('restart_Should_StartTheSessionOnce_When_AskedTwiceAtOnce', async () => {
  const { view, typed } = runningTab({}, { claudeGptCommand: 'claude-via-gpt' });

  const outcomes = await Promise.all([view.carryOut('restartSession', { session: running, variables: 'given', launcher: 'as-it-ran' }), view.carryOut('restartSession', { session: running, variables: 'given', launcher: 'as-it-ran' }), view.carryOut('restartSession', { session: running, variables: 'given', launcher: 'claude-gpt' })]);

  assert.deepEqual({ outcomes, typed: typed() }, { outcomes: [{ ok: true }, { ok: true }, { ok: false, error: 'failed' }], typed: [`pane send-text w2:p1 claude --resume ${running}`] });
});

// Claude Code shows in herdr some seconds after its tab is opened, and the page has its button back before: pressed again, it
// opens the session once. Nor is the session restarted meanwhile: the command would be typed into it
test('reopen_Should_OpenTheSessionOnce_When_AskedAgainBeforeItShows', async () => {
  const { view, typed, changes } = runningTab({}, { readRecords: async () => [], sessions: sessionsOf({ id: running }) });

  const outcomes = [await view.carryOut('reopenSession', { session: running }), await view.carryOut('reopenSession', { session: running }), await view.carryOut('restartSession', { session: running, variables: 'none', launcher: 'as-it-ran' })];

  assert.deepEqual(
    { outcomes, opened: changes.filter((one) => one.startsWith('workspace create')).length, typed: typed() },
    { outcomes: [{ ok: true, target: `#/${running}` }, { ok: true, target: `#/${running}` }, { ok: false, error: 'failed' }], opened: 1, typed: [`pane send-text w5:p1 claude --resume ${running}`] },
  );
});

// The page may have a session closed that runs by now: in a herdr tab it is there to go to; elsewhere it is let be, for two
// processes on one conversation each write it their own way
test('reopen_Should_StartNothing_When_TheSessionRuns', async () => {
  const sessions = sessionsOf({ id: running });
  const inTab = runningTab({}, { sessions });
  const elsewhere = runningTab({ pane: { agent: undefined, pid: 7 } }, { sessions });

  const outcomes = [await inTab.view.carryOut('reopenSession', { session: running }), await elsewhere.view.carryOut('reopenSession', { session: running })];

  assert.deepEqual({ outcomes, changes: [...inTab.changes, ...elsewhere.changes] }, { outcomes: [{ ok: true, target: `#/${running}` }, { ok: false, error: 'failed' }], changes: [] });
});

test('continueTab_Should_ResumeTheSessionOnce_When_AskedTwiceAtOnce', async () => {
  const { view, typed } = runningTab({ pane: { agent: undefined, pid: 7 } }, { readRecords: async () => [], sessions: sessionsOf({ id: running }) });

  const outcomes = await Promise.all([view.carryOut('continueTab', { tab: 'w2:t1' }), view.carryOut('continueTab', { tab: 'w2:t1' })]);

  assert.deepEqual({ outcomes, typed: typed() }, { outcomes: [{ ok: true }, { ok: true }], typed: [`pane send-text w2:p1 claude --resume ${running}`] });
});

// Before its first message a session is saved nowhere, and there is none to resume or to copy by its id: its agent starts anew,
// through GPT where it ran so; and a copy of a Claude Code session is made of that one again
const parent = '5a5e2a10-1111-4222-8333-944455556607';
for (const { what, pane, deps, line } of [
  { what: 'Claude Code', pane: {}, deps: { hasTranscript: async () => false }, line: 'claude' },
  { what: 'Claude Code through GPT', pane: {}, deps: { hasTranscript: async () => false, claudeGptCommand: 'claude-via-gpt', claudeModelOf: async () => undefined, dir: ranThroughGpt(running) }, line: 'claude-via-gpt' },
  { what: 'a copy of a Claude Code session', pane: { argv: ['claude', '--resume', parent, '--fork-session'] }, deps: { hasTranscript: async (/** @type {string} */ session) => session === parent }, line: `claude --resume ${parent} --fork-session` },
  { what: 'Codex', pane: { agent: 'codex' }, deps: { codexThreads: async () => [{ ...codexThread, cwd: undefined }] }, line: 'codex' },
]) {
  test(`${what}: a session before its first message is restarted, and copied, by starting anew`, async () => {
    const session = pane.agent === 'codex' ? codexThread.id : running;
    const restarted = runningTab({ pane }, deps);
    const copied = runningTab({ pane }, deps);

    const outcomes = [await restarted.view.carryOut('restartSession', { session, variables: 'none', launcher: 'as-it-ran' }), await copied.view.carryOut('duplicateTab', { tab: 'w2:t1' })];

    assert.deepEqual({ outcomes, typed: [restarted.typed(), copied.typed()] }, { outcomes: [{ ok: true }, { ok: true, target: '#/pane/w2:p3' }], typed: [[`pane send-text w2:p1 ${line}`], [`pane send-text w2:p3 ${line}`]] });
  });
}

// Claude Code takes a session's name as well as its id, claude --resume "Water the beans" --fork-session: that is no word to type
// into a shell, and one started anew would have nothing of what is in the copy
test('A copy made of a session told by its name is neither restarted nor copied before its first message', async () => {
  const pane = { argv: ['claude', '--resume', 'Water the beans; reboot', '--fork-session'] };
  const [restarted, copied] = [runningTab({ pane }, { hasTranscript: async () => false }), runningTab({ pane }, { hasTranscript: async () => false })];

  const outcomes = [await restarted.view.carryOut('restartSession', { session: running, variables: 'none', launcher: 'as-it-ran' }), await copied.view.carryOut('duplicateTab', { tab: 'w2:t1' })];

  assert.deepEqual(
    { outcomes, ended: restarted.ended, typed: [restarted.typed(), copied.typed()] },
    { outcomes: [{ ok: false, error: 'failed' }, { ok: false, error: 'failed' }], ended: [], typed: [[], []] },
  );
});

// A model's name may hold brackets, which zsh takes for a pattern: it finds no such file and starts nothing
test('restart_Should_QuoteAModelsName_ForTheShell', async () => {
  const { view, typed } = runningTab({}, { claudeGptCommand: 'claude-via-gpt', claudeModelOf: async () => ({ model: 'gpt-6-sol[1m]', at: 1 }) });

  await view.carryOut('restartSession', { session: running, variables: 'given', launcher: 'as-it-ran' });

  assert.deepEqual(typed(), [`pane send-text w2:p1 claude-via-gpt --resume ${running} --model 'gpt-6-sol[1m]'`]);
});

// What cannot be started — Claude Code through GPT by a viewer with no command for that — opens no tab or workspace either:
// an empty one would be left behind
test('A tab or a workspace that herdr does not open is told as not opened, and nothing is started for it', async () => {
  const herdr = tabsHerdr({ fails: true });
  const view = await tabsView(herdr);
  const folder = tempDir('ccw-shop-');

  const outcomes = [await view.carryOut('createTab', { tab: 'w2:t1', start: 'claude', label: 'tests' }), await view.carryOut('duplicateTab', { tab: 'w2:t1' }), await view.carryOut('createWorkspace', { label: 'shop', folder, start: 'claude', create: false })];

  assert.deepEqual(outcomes, Array(3).fill({ ok: false, error: 'failed' }));
  assert.deepEqual(herdr.changes, ['tab create --workspace w2 --cwd D:/shop', 'tab create --workspace w2 --cwd D:/shop', `workspace create --label shop --cwd ${folder}`]);
});

test('A tab or workspace is not opened for an agent the viewer cannot start', async () => {
  const { view, changes } = runningTab({}, { claudeModelOf: async () => ({ model: 'gpt-6-sol', at: 1 }), sessions: sessionsOf({ id: closed }) });
  await view.layout();
  const folder = join(tempDir('ccw-none-'), 'new');

  const outcomes = [await view.carryOut('createTab', { tab: 'w2:t1', start: 'claude-gpt' }), await view.carryOut('duplicateTab', { tab: 'w2:t1' }), await view.carryOut('createWorkspace', { label: 'garden', folder, start: 'claude-gpt', create: true }), await view.carryOut('reopenSession', { session: closed })];

  assert.deepEqual({ outcomes, changes, folderMade: existsSync(folder) }, { outcomes: outcomes.map(() => ({ ok: false, error: 'failed' })), changes: [], folderMade: false });
});

// A tab moved to another workspace has a new pane as herdr tells it, its Claude Code going on in it: the session stays with
// the tab, to be told, quit and restarted there — and does not pass to a tab opened since, should its pane have the old id
test('layout_Should_KeepSessionOfClaude_When_ItsPaneHasANewId', async () => {
  const claudeIn = (/** @type {string} */ pane, /** @type {string} */ tab, /** @type {string} */ terminal, /** @type {number} */ pid) => ({ pane_id: pane, workspace_id: 'w2', tab_id: tab, terminal_id: terminal, cwd: 'D:/shop', agent: 'claude', pid, shell_pid: 7 });
  const { view, panes, ended } = runningTab({ pane: { terminal_id: 'term-1' } });
  await view.layout();
  panes.splice(0, 1, claudeIn('w3:p9', 'w2:t1', 'term-1', 101), claudeIn('w2:p1', 'w2:t2', 'term-2', 555));

  const tabs = (await view.layout()).workspaces[0]?.tabs ?? [];

  assert.deepEqual(
    { sessions: tabs.map((tab) => tab.panes.map((pane) => [pane.id, pane.session])), exited: await view.carryOut('exitSession', { session: running }), ended },
    { sessions: [[['w3:p9', running]], [['w2:p1', undefined]]], exited: { ok: true }, ended: ['101'] },
  );
});

// A tab with nothing running in it — its shell at its prompt, as herdr brings tabs back after a restart of the computer
// — goes on with the conversation that ran last in it: Claude Code resumes it there — through GPT when it ran so —
// or Codex; a tab the history does not know goes on with its folder's latest Claude Code conversation, as
// claude --continue would. Nothing is typed into a tab where something runs, nor is a conversation Claude Code runs now
// — in another tab, in another terminal — started twice; a thread Codex has a lock of may be closed all the same
test('continueTab_Should_ResumeTabsLatestConversationInItsShell_NeverOverWhatRuns', async () => {
  const id = (/** @type {string} */ n) => `a1b2c3d4-1111-4222-8333-9444555566${n}`;
  const [checkout, mail, limits, deploy, editor, notesLatest, notesEarlier, shop] = [id('01'), id('02'), id('03'), id('04'), id('05'), id('06'), id('07'), id('08')];
  const names = ['checkout', 'mail', 'limits', 'notes', 'deploy', 'editor'];
  const herdr = tabsHerdr({
    opened: names.map((label, at) => ({ tab_id: `w2:t${at + 1}`, workspace_id: 'w2', number: at + 1, label, agent_status: 'unknown' })),
    panes: names.map((label, at) => ({ pane_id: `w2:p${at + 1}`, workspace_id: 'w2', tab_id: `w2:t${at + 1}`, cwd: 'D:/web', pid: 300 + at, shell_pid: label === 'editor' ? 400 : 300 + at })),
  });
  const folder = tempDir('ccw-continue-');
  const ran = (/** @type {string} */ tab, /** @type {Partial<import('../public/model/history.js').Place>} */ more = {}) => ({ workspace: 'web', tab, folder: 'D:/web', earlierTabs: [], firstSeen: 1, lastSeen: 2, open: false, ...more });
  await writeFile(join(folder, 'workspaces.json'), JSON.stringify({ [checkout]: ran('checkout'), [mail]: ran('mail', { claudeGpt: true }), [limits]: ran('limits'), [deploy]: ran('deploy'), [editor]: ran('editor') }));
  // the deploy tab's conversation runs now in a terminal of its own
  const records = [{ pid: 900, sessionId: deploy, kind: 'interactive', status: 'idle', updatedAt: 1 }];
  const inWeb = { cwd: 'D:\\web' };
  const view = viewOf({
    herdr: herdr.run,
    readRecords: async () => records,
    codexThreads: async () => [{ id: limits, cwd: 'D:/web', name: undefined, activeAt: 1 }],
    sessions: sessionsOf(
      { id: limits, ...inWeb, agent: 'codex', modifiedAt: 20 },
      { id: notesEarlier, ...inWeb, modifiedAt: 5 },
      { id: notesLatest, ...inWeb, modifiedAt: 9 },
      { id: shop, cwd: 'D:\\shop', modifiedAt: 30 },
    ),
    dir: folder,
    refreshMs: 60_000,
    claudeCommand: 'claude-fast',
    claudeGptCommand: 'claude-via-gpt',
    codexCommand: 'codex-yolo',
  });

  /** @type {import('../public/model/herdr-commands.js').Done[]} */
  const outcomes = [];
  for (let at = 1; at <= names.length; at++) outcomes.push(await view.carryOut('continueTab', { tab: `w2:t${at}` }));

  assert.deepEqual({ outcomes, typed: herdr.changes.filter((change) => change.startsWith('pane send-text')) }, {
    outcomes: [{ ok: true }, { ok: true }, { ok: true }, { ok: true }, { ok: false, error: 'failed' }, { ok: false, error: 'failed' }],
    typed: [`pane send-text w2:p1 claude-fast --resume ${checkout}`, `pane send-text w2:p2 claude-via-gpt --resume ${mail}`, `pane send-text w2:p3 codex-yolo resume ${limits}`, `pane send-text w2:p4 claude-fast --resume ${notesLatest}`],
  });
});

// Enter would run what someone left unfinished at the prompt, the command after it its last words
test('A tab goes on by its command alone, whatever was left unfinished at its prompt', async () => {
  const conversation = 'a1b2c3d4-1111-4222-8333-944455556601';
  const herdr = tabsHerdr({ panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', pid: 300, shell_pid: 300 }] });
  let line = 'rm -r old ';
  /** @type {string[]} */
  const ran = [];
  const view = viewOf({
    herdr: async (args) => {
      const [, command, , ...what] = args;
      if (command === 'send-text') line += what[0];
      if (command === 'send-keys' && what.includes('enter')) ran.push(line);
      if (command === 'send-keys') line = '';
      return herdr.run(args);
    },
    sessions: sessionsOf({ id: conversation, cwd: 'D:\\shop' }),
  });

  const outcome = await view.carryOut('continueTab', { tab: 'w2:t1' });

  assert.deepEqual([outcome, ran], [{ ok: true }, [`claude --resume ${conversation}`]]);
});

// A tab whose last conversation was agy's goes on with it in agy; one agy holds open now — a program's run writing it,
// another terminal — is not started twice
test('continueTab_Should_ResumeAgysConversationInAgy_UnlessAgyHoldsItNow', async () => {
  const [filters, search] = ['c2da1db1-1271-4baa-aac2-0f4026b2453a', '9342f993-b892-4839-845d-ce2d261b092e'];
  const names = ['filters', 'search'];
  const herdr = tabsHerdr({
    opened: names.map((label, at) => ({ tab_id: `w2:t${at + 1}`, workspace_id: 'w2', number: at + 1, label, agent_status: 'unknown' })),
    panes: names.map((label, at) => ({ pane_id: `w2:p${at + 1}`, workspace_id: 'w2', tab_id: `w2:t${at + 1}`, cwd: 'D:/shop', pid: 300 + at, shell_pid: 300 + at })),
  });
  const folder = tempDir('ccw-continue-agy-');
  const ran = (/** @type {string} */ tab) => ({ workspace: 'web', tab, folder: 'D:/shop', earlierTabs: [], firstSeen: 1, lastSeen: 2, open: false });
  await writeFile(join(folder, 'workspaces.json'), JSON.stringify({ [filters]: ran('filters'), [search]: ran('search') }));
  const view = viewOf({
    herdr: herdr.run,
    agyRuns: async () => [{ serverPid: 51520, folder: 'D:\\shop', conversation: search, print: true, ended: false, startedAt: 1000 }],
    sessions: sessionsOf({ id: filters, agent: 'agy' }, { id: search, agent: 'agy' }),
    dir: folder,
    refreshMs: 60_000,
    agyCommand: 'agy',
  });

  const outcomes = [await view.carryOut('continueTab', { tab: 'w2:t1' }), await view.carryOut('continueTab', { tab: 'w2:t2' })];

  assert.deepEqual({ outcomes, typed: herdr.changes.filter((change) => change.startsWith('pane send-text')) }, { outcomes: [{ ok: true }, { ok: false, error: 'failed' }], typed: [`pane send-text w2:p1 agy --conversation ${filters}`] });
});

// Exit in a session's details: what runs over its tab's shell — Claude Code, or Codex — ends, its turn and background
// commands with it, the tab left at its shell's prompt, nothing typed there; a session in no herdr tab, or a pane whose
// shell herdr does not tell — what to end and what to leave unknown — is not touched. Codex is ended by its own program's name:
// on Windows npm's launcher is in front of it, and ended alone leaves Codex reading the terminal
test('exit_Should_EndWhatRunsOverTabsShell_ForClaudeAndCodex_LeavingTheShell', async () => {
  const thread = '01a13a06-5376-7481-9aa7-ec19297d2f7c';
  const unknownShell = '9a1c2a10-1111-4222-8333-000000000301';
  const herdr = fakeHerdr({
    workspaces: [{ workspace_id: 'w2', label: 'web' }],
    tabs: ['shop', 'maps', 'notes'].map((label, at) => ({ tab_id: `w2:t${at + 1}`, workspace_id: 'w2', number: at + 1, label, agent_status: 'idle' })),
    panes: [
      { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101, shell_pid: 100 },
      { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t2', cwd: 'D:/maps', agent: 'codex', terminal_title_stripped: 'Draw the old map | maps', pid: 201, shell_pid: 200 },
      { pane_id: 'w2:p3', workspace_id: 'w2', tab_id: 'w2:t3', cwd: 'D:/notes', agent: 'claude', pid: 301 },
    ],
  });
  /** The processes ended, with the program told. @type {(number | string)[]} */
  const ended = [];
  const records = [runningRecord, { pid: 301, sessionId: unknownShell, kind: 'interactive', status: 'idle', updatedAt: 1 }];
  const view = viewOf({
    herdr,
    readRecords: async () => records,
    codexThreads: async () => [{ id: thread, cwd: 'D:/maps', name: 'Draw the old map', activeAt: 2 }],
    restart: { env: [], shell: 'posix', endProcess: async (pid, program) => (ended.push(program === undefined ? pid : `${pid} ${program}`), true) },
  });

  const outcomes = [await view.carryOut('exitSession', { session: running }), await view.carryOut('exitSession', { session: thread }), await view.carryOut('exitSession', { session: unknownShell }), await view.carryOut('exitSession', { session: '9a1c2a10-1111-4222-8333-000000000999' })];

  assert.deepEqual({ outcomes, ended }, { outcomes: [{ ok: true }, { ok: true }, { ok: false, error: 'failed' }, { ok: false, error: 'failed' }], ended: [101, '201 codex'] });
});

// An agy session restarted where it runs: what runs over its tab's shell ends — leaving the shell — and agy starts
// again in its tab resuming its conversation, or anew before its first message (no synthetic started id typed), with
// none of Claude Code's restart variables; refused without touching the pane when the viewer has no agy command, a
// Claude launcher is asked, herdr tells no shell, or the process does not end
test('restart_Should_EndAgyOverItsShell_AndResumeConversationOrStartFreshInItsTab', async () => {
  const filters = 'c2da1db1-1271-4baa-aac2-0f4026b2453a';
  const unknownShell = '9342f993-b892-4839-845d-ce2d261b092e';
  const filtersRun = { serverPid: 51520, folder: 'D:\\shop', conversation: filters, print: false, ended: false, startedAt: 1000 };
  const freshRun = { serverPid: 51521, folder: 'D:\\shop', conversation: undefined, print: false, ended: false, startedAt: 2000 };
  const freshId = agyStartedId(freshRun);
  const runs = [
    filtersRun,
    freshRun,
    { serverPid: 51522, folder: 'D:\\shop', conversation: unknownShell, print: false, ended: false, startedAt: 3000 },
  ];
  /** @type {FakePane} */
  const filtersPane = { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'agy', pid: 51520, shell_pid: 51500, argv: ['agy', '--conversation', filters] };
  /** @type {FakePane[]} */
  const panes = [
    filtersPane,
    { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t2', cwd: 'D:/shop', agent: 'agy', pid: 51521, shell_pid: 51501, argv: ['agy'] },
    { pane_id: 'w2:p3', workspace_id: 'w2', tab_id: 'w2:t3', cwd: 'D:/shop', agent: 'agy', pid: 51522, argv: ['agy', '--conversation', unknownShell] },
  ];
  const herdr = tabsHerdr({
    opened: ['filters', 'fresh', 'unknown'].map((label, at) => ({ tab_id: `w2:t${at + 1}`, workspace_id: 'w2', number: at + 1, label, agent_status: 'idle' })),
    panes,
  });
  /** @type {number[]} */
  const ended = [];
  /** @type {number[]} */
  const vouched = [];
  const env = [{ name: 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP', value: '1' }];
  /** @param {number} pid */
  const backToTheShell = (pid) => {
    const pane = panes.find((one) => one.pid === pid);
    if (pane !== undefined) Object.assign(pane, { pid: pane.shell_pid, argv: undefined });
    return true;
  };
  /** @param {{ hasAgy?: boolean, ends?: boolean, refreshMs?: number }} [setup] */
  const viewer = ({ hasAgy = true, ends = true, refreshMs = 0 } = {}) =>
    viewOf({
      herdr: herdr.run,
      agyRuns: async () => runs,
      agySeen: (pids) => vouched.push(...pids),
      refreshMs,
      agyCommand: hasAgy ? 'my-agy' : undefined,
      restart: { env, shell: 'powershell', endProcess: async (pid) => (ended.push(pid), ends && backToTheShell(pid)) },
    });

  // cached view & agyProcessesTold before restart: once restarted with a new process, the next layout sees it
  const cached = viewer({ refreshMs: 60_000 });
  await cached.layout();
  const resumed = await cached.carryOut('restartSession', { session: filters, variables: 'none', launcher: 'as-it-ran' });
  Object.assign(filtersPane, { pid: 51599, argv: ['agy', '--conversation', filters] });
  await cached.layout();
  const vouchedAfterRestart = vouched.includes(51599);
  filtersRun.serverPid = 51599;

  const fresh = await viewer().carryOut('restartSession', { session: freshId, variables: 'given', launcher: 'as-it-ran' });
  const refused = [
    await viewer({ hasAgy: false }).carryOut('restartSession', { session: filters, variables: 'none', launcher: 'as-it-ran' }),
    await viewer().carryOut('restartSession', { session: filters, variables: 'none', launcher: 'claude-gpt' }),
    await viewer().carryOut('restartSession', { session: unknownShell, variables: 'none', launcher: 'as-it-ran' }),
    await viewer({ ends: false }).carryOut('restartSession', { session: filters, variables: 'none', launcher: 'as-it-ran' }),
  ];

  assert.deepEqual(
    { resumed, fresh, refused, ended, typed: herdr.changes, vouchedAfterRestart },
    {
      resumed: { ok: true },
      fresh: { ok: true },
      refused: [
        { ok: false, error: 'failed' },
        { ok: false, error: 'failed' },
        { ok: false, error: 'failed' },
        { ok: false, error: 'failed' },
      ],
      ended: [51520, 51521, 51599],
      typed: [
        `pane send-text w2:p1 my-agy --conversation ${filters}`,
        'pane send-keys w2:p1 enter',
        'pane send-text w2:p2 my-agy',
        'pane send-keys w2:p2 enter',
      ],
      vouchedAfterRestart: true,
    },
  );
});

test('After a viewer restart two empty Codex sessions keep their own model controls in their original terminals', async () => {
  const herdr = tabsHerdr({ panes: [
    { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', terminal_id: 'term_a', cwd: 'D:/web', agent: 'codex', pid: 301 },
    { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t2', terminal_id: 'term_b', cwd: 'D:/web', agent: 'codex', pid: 302 },
  ] });
  const threads = ['second', 'first', 'elsewhere'].map((id) => ({ id, cwd: undefined, name: undefined, activeAt: undefined }));
  const view = await viewWithHistory(herdr, {
    first: { workspace: 'web', terminal: 'term_a' },
    second: { workspace: 'web', terminal: 'term_b' },
  }, threads);
  assert.deepEqual(await placeOf(view, 'first'), { kind: 'pane', session: 'first', agent: 'codex', pane: 'w2:p1', status: 'idle' });
  assert.deepEqual(await placeOf(view, 'second'), { kind: 'pane', session: 'second', agent: 'codex', pane: 'w2:p2', status: 'idle' });
  assert.deepEqual(await placeOf(view, 'elsewhere'), { kind: 'outside-herdr', status: 'idle' });
});

test('The files button for a fresh Codex session uses its own pane even in a split tab', async () => {
  const herdr = tabsHerdr({ panes: [
    { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/web' },
    { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'codex' },
  ] });
  const view = await viewWithHistory(herdr, {}, [{ id: running, cwd: undefined, name: undefined, activeAt: undefined }]);
  const layout = parseHerdrLayout(await view.layout());

  assert.equal(terminalFolder(layout, { kind: 'session', id: running }), 'D:/shop');
});

test('A Codex tab keeps its feed when the thread moves into a worktree and the shell stays in the original folder', async () => {
  const herdr = tabsHerdr({
    panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', terminal_id: 'term_shop', cwd: 'D:/shop', agent: 'codex', terminal_title_stripped: 'List orders | shop', pid: 301 }],
    screens: ['› Sort them by day\n\n• Done.\n\n› Ask Codex to do anything\n'],
  });
  const view = await viewWithHistory(herdr, {
    older: { workspace: 'web', terminal: 'term_shop' },
    other: { workspace: 'web', terminal: 'term_other' },
    orders: { workspace: 'web', terminal: 'term_shop' },
  }, [
    { id: 'older', cwd: 'C:/worktrees/old/shop', name: 'List', activeAt: 1 },
    { id: 'other', cwd: 'C:/worktrees/other/shop', name: 'List orders', activeAt: 2 },
    { id: 'orders', cwd: 'C:/worktrees/new/shop', name: 'List orders', activeAt: 3 },
  ], { lastPrompts: { orders: 'Sort them by day', other: 'List the orders' } });

  const layout = await view.layout();
  assert.equal(layout.workspaces[0]?.tabs[0]?.panes[0]?.session, 'orders');
  assert.deepEqual(await placeOf(view, 'orders'), { kind: 'pane', session: 'orders', agent: 'codex', pane: 'w2:p1', status: 'idle' });
  assert.deepEqual(await placeOf(view, 'other'), { kind: 'outside-herdr', status: 'idle' });
});

test('Codex working over its prompt lights the session, tab and workspace and queues messages despite an idle snapshot', async () => {
  const herdr = tabsHerdr({
    panes: [{ pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'codex', agent_status: 'idle', pid: 301 }],
    screens: [[
      'Working (1m 15s • esc to interrupt) · 1 background terminal running · /ps to view · /stop to close',
      '  └ Tip: Use the keyboard', '', '────────────', '› Ask Codex to do anything', '────────────', '  shop · Context 36% used',
    ].join('\n')],
  });
  const view = await viewWithHistory(herdr, {}, [{ id: running, cwd: 'D:/shop', name: undefined, activeAt: 1 }]);
  const workspace = (await view.layout()).workspaces[0];
  const tab = workspace?.tabs[0];
  assert.deepEqual([tab?.panes[0]?.status, tab?.status, workspace?.status], ['working', 'working', 'working']);
  assert.deepEqual(await placeOf(view, running), { kind: 'pane', session: running, agent: 'codex', pane: 'w2:p1', status: 'busy' });
});

// Someone is waited for there: that comes before what goes on in the background beside it
test('A tab where an agent asks is told so though another one works in it over its prompt', async () => {
  const pane = { workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop' };
  const view = viewOf({
    herdr: async (args) => args[1] === 'read'
      ? { ok: true, json: undefined, text: ['Working (15s • esc to interrupt)', '', '────────────', '› Ask Codex to do anything', '────────────', '  shop · Context 36% used'].join('\n') }
      : fakeHerdr({
          workspaces: [{ workspace_id: 'w2', label: 'web', agent_status: 'blocked' }],
          tabs: [{ tab_id: 'w2:t1', workspace_id: 'w2', number: 1, label: 'shop', agent_status: 'blocked' }],
          panes: [{ ...pane, pane_id: 'w2:p1', agent: 'claude', agent_status: 'blocked', pid: 101 }, { ...pane, pane_id: 'w2:p2', agent: 'codex', agent_status: 'idle', pid: 301 }],
        })(args),
    codexThreads: async () => [codexThread],
  });

  const workspace = (await view.layout()).workspaces[0];

  assert.deepEqual([workspace?.status, workspace?.tabs[0]?.status, workspace?.tabs[0]?.panes.map((one) => one.status)], ['blocked', 'blocked', ['blocked', 'working']]);
});

test('Restart resumes only the selected Codex thread in its own pane after the previous client exits', async () => {
  const thread = '01a13a06-5376-7481-9aa7-ec19297d2f7c';
  const pane = { pane_id: 'w2:p2', workspace_id: 'w2', tab_id: 'w2:t2', cwd: 'D:/maps', agent: 'codex', terminal_title_stripped: 'Draw the old map | maps', pid: 201, shell_pid: 200 };
  const herdr = tabsHerdr({ panes: [
    { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'claude', pid: 101, shell_pid: 100 },
    pane,
  ] });
  /** @type {number[]} */
  const ended = [];
  let ends = false;
  let foreground = 201;
  const view = viewOf({
    herdr: herdr.run,
    records: [runningRecord],
    codexThreads: async () => [{ id: thread, cwd: 'D:/maps', name: 'Draw the old map', activeAt: 2 }],
    codexCommand: 'my-codex',
    restart: { env: [{ name: 'CLAUDE_ONLY', value: '1' }], shell: 'powershell', endProcess: async (pid) => {
      ended.push(pid);
      pane.pid = foreground;
      return ends;
    } },
  });
  assert.equal((await view.carryOut('restartSession', { session: thread, variables: 'none', launcher: 'claude-gpt' })).ok, false);
  assert.equal((await view.carryOut('restartSession', { session: thread, variables: 'none', launcher: 'as-it-ran' })).ok, false);
  assert.deepEqual(herdr.changes, []);
  ends = true;
  foreground = 302;
  assert.equal((await view.carryOut('restartSession', { session: thread, variables: 'none', launcher: 'as-it-ran' })).ok, false);
  assert.deepEqual(herdr.changes, []);
  pane.pid = 201;
  foreground = pane.shell_pid;
  assert.deepEqual(await view.carryOut('restartSession', { session: thread, variables: 'none', launcher: 'as-it-ran' }), { ok: true });
  assert.deepEqual(ended, [201, 201, 201]);
  assert.deepEqual(herdr.changes, [`pane send-text w2:p2 my-codex resume ${thread}`, 'pane send-keys w2:p2 enter']);
});

test('A finished Codex answer lights its pane, tab and workspace even when Herdr reports idle', async () => {
  const home = tempDir('ccw-codex-lamp-');
  const locks = join(home, 'thread-writer-locks');
  const codexRoot = join(home, 'sessions');
  const day = join(codexRoot, '2026', '12', '16');
  await mkdir(locks);
  await mkdir(day, { recursive: true });
  await writeFile(join(locks, running + '.lock'), '');
  const path = join(day, 'rollout-2026-12-16T12-00-00-' + running + '.jsonl');
  await writeFile(path, JSON.stringify({ type: 'session_meta', payload: { id: running, source: 'cli', cwd: 'D:/shop' } }) + '\n');
  /** @param {string} type @param {number} second */
  const event = (type, second) => appendFile(path, JSON.stringify({ type: 'event_msg', timestamp: `2026-12-16T12:00:0${second}Z`, payload: { type } }) + '\n');
  const index = createSessionIndex(tempDir('ccw-projects-'), { codexRoot, summaryBudgetMs: 1000, missRetryMs: 0 });
  const threads = createCodexThreads({ home, summaryOf: index.summaryOf, held: async () => true });
  const pane = { pane_id: 'w2:p1', workspace_id: 'w2', tab_id: 'w2:t1', cwd: 'D:/shop', agent: 'codex', agent_status: 'idle', state_change_seq: 42 };
  const herdr = tabsHerdr({ panes: [pane] });
  const view = viewOf({ herdr: herdr.run, codexThreads: threads.open, dir: home });
  /** @type {import('../public/model/lamps.js').SeenPanes} */
  let seen = new Map();
  const layout = async () => parseHerdrLayout(await view.layout());
  const lamps = async () => {
    const workspace = (await layout()).workspaces[0];
    const tab = workspace?.tabs[0];
    const session = tab?.panes[0];
    assert.ok(workspace && tab && session && session.session === running);
    return [paneLamp(session, seen), groupLamp(tab.status, tab.panes, seen), groupLamp(workspace.status, tab.panes, seen)];
  };

  await event('task_started', 1);
  await event('task_complete', 2);
  assert.deepEqual(await lamps(), ['ready', 'ready', 'ready']);
  seen = answersSeen(await layout(), { kind: 'session', id: running }, seen).reduce(withMark, seen);
  assert.deepEqual(await lamps(), ['idle', 'idle', 'idle']);

  await event('task_started', 3);
  await event('task_complete', 4);
  assert.deepEqual(await lamps(), ['ready', 'ready', 'ready']);

  await event('task_started', 5);
  await event('turn_aborted', 6);
  assert.equal((await lamps())[0], 'idle');
  await appendFile(path, JSON.stringify({ type: 'event_msg', timestamp: '2026-12-16T12:00:07Z', payload: { type: 'task_complete', last_agent_message: null } }) + '\n');
  assert.equal((await lamps())[0], 'idle');
});
