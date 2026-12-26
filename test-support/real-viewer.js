// The server, started over what a viewer in memory is given (memory-viewer.js: Knows): the same questions can be put to
// both, and their answers compared (test/memory-viewer.test.js). Its home is a folder of the test's; the paths a test
// writes, /home/ann, are in there.
import { mkdir, realpath, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { startServer } from '../server/app.js';
import { createBookmarkFile } from '../server/bookmarks.js';
import { createCheckFile } from '../server/checks.js';
import { createComposer } from '../server/composer.js';
import { createDeskFiles } from '../server/desk-files.js';
import { createDesks } from '../server/desks.js';
import { createDiagnosticsLog } from '../server/diagnostics.js';
import { createHerdrView } from '../server/herdr-view.js';
import { createHiddenPanes } from '../server/hidden-panes.js';
import { createHiddenWorkspaces } from '../server/hidden-workspaces.js';
import { createKeptFile } from '../server/kept.js';
import { createLaterFile } from '../server/later.js';
import { createPhrasesFile } from '../server/phrases.js';
import { createPinsFile } from '../server/pins.js';
import { createPromptFiles } from '../server/prompt-files.js';
import { createRecentIconsFile } from '../server/recent-icons.js';
import { createSeenFile } from '../server/seen.js';
import { createSessionIndex } from '../server/sessions.js';
import { createUnlitTabs } from '../server/unlit-tabs.js';
import { createUploads } from '../server/uploads.js';
import { createWorkspaceGroups } from '../server/workspace-groups.js';
import { tempDir } from './temp-dir.js';

/**
 * @typedef {import('./memory-viewer.js').Knows} Knows
 * @typedef {(request: string, told?: Readonly<Record<string, unknown>>) => Promise<{ status: number, text: string }>} Ask —
 *   request: "GET /api/live"; told: what goes with it, in its address or its body
 */

const written = '2026-11-09T09:00:00.000Z';

/**
 * A viewer asked as the page asks it.
 * @param {(address: string, init: RequestInit) => Promise<Response>} fetch
 * @returns {Ask}
 */
export const askedBy = (fetch) => async (request, told = {}) => {
  const [method = 'GET', path = ''] = request.split(' ');
  const query = new URLSearchParams(Object.entries(told).map(([name, value]) => [name, String(value)]));
  const headers = { 'Content-Type': 'application/json', 'X-Viewer': '1' };
  const response = await (method === 'GET' ? fetch(`${path}?${query}`, { headers }) : fetch(path, { method, headers, body: JSON.stringify(told) }));
  return { status: response.status, text: await response.text() };
};

/**
 * @param {import('node:test').TestContext} t @param {Knows} knows
 * @returns {Promise<Ask>}
 */
export async function startRealViewer(t, knows) {
  // on a Mac the folder of temporary files is a link, and the server tells some paths without it
  const root = await realpath(tempDir('real-viewer-'));
  /** @param {string} text — with paths of the test's */
  const there = (text) => text.replaceAll('/home/ann', `${root}/home/ann`);
  /** @param {string} name */
  const kept = (name) => join(root, 'kept', name);
  await layOut(knows, { projects: join(root, 'projects'), there });

  const { run, records } = fakeHerdr(knows.herdr ?? {}, there);
  const readRecords = async () => records;
  const index = createSessionIndex(join(root, 'projects'), { summaryBudgetMs: 1500, missRetryMs: 0 });
  const herdrView = createHerdrView({
    herdr: run,
    readRecords,
    codexThreads: async () => [],
    icons: { iconsOf: async () => new Map(), setIcon: async () => undefined },
    hidden: createHiddenPanes(kept('hidden-panes.json')),
    hiddenWorkspaces: createHiddenWorkspaces(kept('hidden-workspaces.json')),
    workspaceGroups: createWorkspaceGroups(kept('groups.json')),
    unlitTabs: createUnlitTabs(kept('unlit-tabs.json')),
    recentIcons: createRecentIconsFile(kept('recent-icons.json')),
    file: kept('workspaces.json'),
    refreshMs: 0,
    trust: { looks: 1, stepMs: 1 },
    claudeCommand: 'claude',
    codexCommand: 'codex',
    listed: () => index.list(),
    restart: { env: [], shell: 'posix', endProcess: async () => false },
  });
  /** @param {string} id @returns {Promise<import('../server/desks.js').SessionPlace | undefined>} */
  const place = async (id) => {
    const info = await index.info(id);
    if (info === undefined) return undefined;
    const { sessions } = await herdrView.workspacesOf([info]);
    return { startedIn: info.startedIn, workspace: sessions[id] };
  };
  const server = await startServer({
    index,
    herdrView,
    composer: createComposer({ readRecords, herdr: run, codexPlace: herdrView.codexPlace }),
    desks: createDesks({ registry: kept('desks.json'), files: createDeskFiles(), limit: 200, place }),
    bookmarks: createBookmarkFile(kept('bookmarks.json')),
    checks: createCheckFile(kept('checks.json')),
    later: createLaterFile(kept('later.json')),
    pins: createPinsFile(kept('pins.json')),
    seen: createSeenFile(kept('seen.json'), { limit: 100 }),
    kept: createKeptFile(kept('kept.json'), { limit: 100 }),
    phrases: createPhrasesFile(kept('phrases.json')),
    diagnostics: createDiagnosticsLog(kept('diagnostics.jsonl'), { maxBytes: 1_000_000 }),
    uploads: createUploads(kept('uploads')),
    promptFiles: createPromptFiles(kept('prompts')),
    terminals: { stream: async () => undefined, type: async () => ({ ok: true }) },
    usage: async () => undefined,
    system: { read: async () => ({ cpu: 3, memory: { used: 1, total: 2 }, gpu: undefined }) },
    processes: { read: async () => [] },
    tabMemory: async () => ({}),
    isRunning: async () => false,
    editor: undefined,
    fileManager: async () => true,
    commands: async () => [],
    codexInUse: async () => false,
    about: { name: 'viewer', version: '1.0.0' },
    palette: 'clay',
    publicAddresses: [],
    host: '127.0.0.1',
    port: 0,
    pollMs: 1000,
    changesEveryMs: 1000,
  });
  t.after(() => server.close());

  const origin = `http://127.0.0.1:${server.port}`;
  const ask = askedBy((address, init) => fetch(`${origin}${address}`, { ...init, headers: { ...init.headers, Origin: origin } }));
  return async (request, told = {}) => {
    const { status, text } = await ask(request, JSON.parse(there(JSON.stringify(told))));
    return { status, text: text.replaceAll(root, '') };
  };
}

/**
 * The sessions, the desks and the files on the disk, as Claude Code and the viewer write them.
 * @param {Knows} knows @param {{ projects: string, there: (path: string) => string }} where — projects: Claude Code's folder of transcripts
 */
async function layOut({ sessions = [], desks = [], files = {} }, { projects, there }) {
  /** @param {string} path @param {string} text */
  const put = async (path, text) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  };
  for (const [path, text] of Object.entries(files)) await put(there(path), text);
  for (const { id, title, cwd = '', said, project, activeAt } of sessions) {
    await mkdir(there(cwd), { recursive: true });
    const entries = [{ type: 'custom-title', customTitle: title }, { type: 'system', subtype: 'note', cwd: there(cwd), entrypoint: 'cli' }, ...said];
    const lines = entries.map((entry, at) => JSON.stringify({ sessionId: id, uuid: `${id}-${at}`, timestamp: new Date(activeAt).toISOString(), ...entry }));
    const transcript = join(projects, project, `${id}.jsonl`);
    await put(transcript, `${lines.join('\n')}\n`);
    await utimes(transcript, activeAt / 1000, activeAt / 1000);
  }
  for (const { name, folder, notes = [], pins = [] } of desks) {
    const desk = {
      name,
      notes: notes.map((text, at) => ({ id: `${name}-${at}`, text, at: written, shown: 'panel' })),
      pins: pins.map((path) => ({ path: there(path), at: written })),
      history: [],
    };
    await put(there(`${folder}/.desks/${name}.json`), JSON.stringify(desk));
  }
}

/**
 * herdr as its command answers, with the workspaces and the tabs a viewer in memory is given; records: what Claude Code
 * keeps of the sessions it runs there.
 * @param {import('./memory-herdr.js').Workspaces} known @param {(path: string) => string} there — a path of the test's on this computer
 */
function fakeHerdr(known, there) {
  /**
   * @typedef {{ id: string, pane: string, number: number, label: string, status: string, cwd: string, title: string | undefined, pid: number }} Tab —
   *   title: of the session its agent runs, none: a shell
   * @typedef {{ id: string, label: string, tabs: Tab[] }} Workspace
   */
  /** @type {Workspace[]} */
  const workspaces = [];
  /** @type {unknown[]} */
  const records = [];
  let pid = 100;
  /** @param {string} label */
  const openWorkspace = (label) => {
    /** @type {Workspace} */
    const workspace = { id: `w${workspaces.length + 1}`, label, tabs: [] };
    workspaces.push(workspace);
    return workspace;
  };
  /** @param {Workspace | undefined} workspace @param {{ cwd: string, label?: string, status?: string, title?: string | undefined }} what */
  const openTab = (workspace, { cwd, label, status = 'unknown', title }) => {
    const number = Math.max(0, ...(workspace?.tabs ?? []).map((tab) => tab.number)) + 1;
    pid += 1;
    const tab = { id: `${workspace?.id}:t${number}`, pane: `${workspace?.id}:p${number}`, number, label: label ?? String(number), status, cwd, title, pid };
    workspace?.tabs.push(tab);
    return tab;
  };
  for (const [name, inWorkspace] of Object.entries(known)) {
    const workspace = openWorkspace(name);
    /** @type {[string, import('./memory-herdr.js').TabKnown][]} */
    const tabs = Object.entries(inWorkspace);
    for (const [label, { session: running, status = running && 'idle' }] of tabs) {
      const tab = openTab(workspace, { cwd: there(running?.cwd ?? '/home/ann'), label, title: running?.title, ...(status && { status }) });
      if (running !== undefined) records.push({ pid: tab.pid, startedAt: 1, sessionId: running.id, cwd: tab.cwd, kind: 'interactive', status: 'idle', updatedAt: 1 });
    }
  }

  /** @param {{ tabs: Tab[] }} workspace */
  const statusOf = ({ tabs }) => ['done', 'idle', 'unknown'].find((status) => tabs.some((tab) => tab.status === status));
  const snapshot = () => {
    const tabs = workspaces.flatMap((workspace) => workspace.tabs.map((tab) => ({ workspace_id: workspace.id, ...tab })));
    return {
      workspaces: workspaces.map((one, at) => ({ workspace_id: one.id, label: one.label, number: at + 1, agent_status: statusOf(one), active_tab_id: one.tabs[0]?.id })),
      tabs: tabs.map(({ id, workspace_id, number, label, status }) => ({ tab_id: id, workspace_id, number, label, agent_status: status })),
      panes: tabs.map(({ id, pane, workspace_id, cwd, status, title }) => ({
        pane_id: pane,
        tab_id: id,
        workspace_id,
        terminal_id: pane,
        cwd,
        agent_status: status,
        ...(title && { agent: 'claude', terminal_title_stripped: title }),
      })),
      agents: tabs.filter(({ title }) => title !== undefined).map(({ pane }, at) => ({ pane_id: pane, state_change_seq: at + 1 })),
      layouts: tabs.map(({ id, pane }) => ({ tab_id: id, panes: [{ pane_id: pane, rect: { x: 0, y: 0, width: 100, height: 30 } }] })),
    };
  };
  /**
   * One of a list named, moved or closed. @template {{ id: string, label: string }} One
   * @param {One[]} list @param {readonly string[]} args @returns {boolean} — whether it is there
   */
  const change = (list, [, command, id, value = '']) => {
    const at = list.findIndex((one) => one.id === id);
    const one = list[at];
    if (one === undefined) return false;
    if (command === 'rename') one.label = value;
    if (command === 'close' || command === 'move') list.splice(at, 1);
    if (command === 'move') list.splice(Number(value) > at ? Number(value) - 1 : Number(value), 0, one);
    return true;
  };

  /** @param {unknown} result */
  const done = (result) => ({ ok: /** @type {const} */ (true), json: { result }, text: '' });
  /** @type {import('../server/composer.js').RunHerdr} */
  const run = async (args) => {
    const [subject, command, id] = args;
    /** What is told by its name: "--cwd". @param {string} name */
    const told = (name) => args[args.indexOf(name) + 1] ?? '';
    switch (`${subject} ${command}`) {
      case 'api snapshot':
        return done({ snapshot: snapshot() });
      case 'pane list':
        return done({ panes: snapshot().panes });
      case 'pane process-info':
        return done({ process_info: { foreground_processes: workspaces.flatMap(({ tabs }) => tabs.filter(({ pane }) => pane === told('--pane'))) } });
      case 'pane read':
        return done(undefined);
      case 'workspace create':
      case 'tab create': {
        const workspace = subject === 'tab' ? workspaces.find((one) => one.id === told('--workspace')) : openWorkspace(told('--label'));
        const tab = openTab(workspace, { cwd: told('--cwd') });
        return done({ tab: { tab_id: tab.id }, root_pane: { pane_id: tab.pane } });
      }
      // into a tab of its own in another workspace
      case 'pane move': {
        const from = workspaces.flatMap(({ tabs }) => tabs).find(({ pane }) => pane === id);
        const moved = openTab(workspaces.find((one) => one.id === told('--workspace')), { cwd: from?.cwd ?? '', label: told('--label') });
        for (const { tabs } of workspaces) if (from !== undefined) change(tabs, ['tab', 'close', from.id]);
        return done({ move_result: { created_tab: { tab_id: moved.id }, pane: { pane_id: moved.pane } } });
      }
      default: {
        const isThere = subject === 'tab' ? workspaces.some(({ tabs }) => change(tabs, args)) : change(workspaces, args);
        return isThere ? done({}) : { ok: false, error: `no ${subject} ${id}`, missing: false };
      }
    }
  };
  return { run, records };
}
