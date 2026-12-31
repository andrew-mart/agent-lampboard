// The viewer, started over what a viewer in memory is given (memory-viewer.js: Knows): the same questions can be put to
// both, and their answers compared (test/memory-viewer.test.js). Its home is a folder of the test's; the paths a test
// writes, /home/ann, are in there.
import { mkdir, realpath, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { splitTabIcon } from '../public/model/tab-icon.js';
import { openViewerState } from '../server/viewer-state.js';
import { startViewer } from '../server/viewer.js';
import { haveHomeAt } from './home-folder.js';
import { home } from './memory-disk.js';
import { keepOwnAgentsOut } from './own-agents.js';
import { tempDir } from './temp-dir.js';

/**
 * @typedef {import('./memory-viewer.js').Knows} Knows
 * @typedef {(request: string, told?: Readonly<Record<string, unknown>>, changeId?: string) => Promise<{ status: number, text: string }>} Ask —
 *   request: "GET /api/live"; told: what goes with it, in its address or its body; changeId: of a change, the id that it is told
 *   under
 */

const written = '2026-11-09T09:00:00.000Z';

/**
 * A viewer asked as the page asks it.
 * @param {(address: string, init: RequestInit) => Promise<Response>} fetch
 * @returns {Ask}
 */
export const askedBy = (fetch) => async (request, told = {}, changeId) => {
  const [method = 'GET', path = ''] = request.split(' ');
  const query = new URLSearchParams(Object.entries(told).map(([name, value]) => [name, String(value)]));
  const headers = { 'Content-Type': 'application/json', 'X-Viewer': '1', ...(changeId === undefined ? {} : { 'X-Viewer-Change': changeId }) };
  const response = await (method === 'GET' ? fetch(`${path}?${query}`, { headers }) : fetch(path, { method, headers, body: JSON.stringify(told) }));
  return { status: response.status, text: await response.text() };
};

/** A computer that has nothing to do, and that nothing is done on. @type {import('../server/this-computer.js').ThisComputer} */
export const idleComputer = {
  isAlive: () => true,
  bootedAt: 0,
  agyAmong: async () => [],
  agyModels: async () => '',
  isLockHeld: async () => false,
  endProcess: async () => false,
  processTree: async () => [],
  system: { read: async () => ({ cpu: 3, memory: { used: 1, total: 2 }, gpu: undefined }) },
  processes: { read: async () => [] },
  openInFileManager: async () => true,
};

/**
 * A viewer started for a test over the folders of a home: claude, gemini and codex, where the agents keep their files, and
 * kept, where the viewer does.
 * @param {import('node:test').TestContext} t
 * @param {string} home
 * @param {Pick<import('../server/viewer.js').ViewerParts, 'herdr'> & Partial<import('../server/viewer.js').ViewerParts>} parts — but
 *   for what is told here, it is on an idle computer, and has nothing that a viewer can do without
 * @returns {Promise<string>} — its address
 */
export async function startViewerIn(t, home, parts) {
  keepOwnAgentsOut(t);
  const state = parts.state ?? openViewerState(join(home, 'kept'));
  const viewer = await startViewer({
    state,
    agentSettings: {
      claude: { folder: join(home, 'claude'), stateFile: join(home, '.claude.json'), command: 'my-claude', gptCommand: undefined },
      agy: { folder: join(home, 'gemini'), command: 'my-agy' },
      codex: { folder: join(home, 'codex'), command: 'my-codex', chatgptUsageFile: undefined },
    },
    restartEnv: [],
    computer: idleComputer,
    openInEditor: undefined,
    vscodeCli: undefined,
    csharpServer: undefined,
    nameModel: undefined,
    power: undefined,
    browse: [],
    computers: [],
    about: { name: 'viewer', version: '1.0.0' },
    palette: 'clay',
    port: 0,
    publicAddresses: [],
    ...parts,
  });
  t.after(() => {
    viewer.close();
    state.close();
  });
  return `http://127.0.0.1:${viewer.port}`;
}

/**
 * @param {import('node:test').TestContext} t @param {Knows} knows
 * @param {Partial<import('../server/viewer.js').ViewerParts>} [parts] - what a test gives it beside
 * @returns {Promise<Ask>}
 */
export async function startRealViewer(t, knows, parts = {}) {
  // on a Mac the folder of temporary files is a link, and the server tells some paths without it
  const root = await realpath(tempDir('real-viewer-'));
  /** @param {string} text — with paths of the test's */
  const there = (text) => text.replaceAll('/home/ann', `${root}/home/ann`);
  haveHomeAt(t, there(home));
  const { run, records } = fakeHerdr(knows.herdr ?? {}, there);
  await layOut(knows, { claude: join(root, 'claude'), records, there });
  const kept = join(root, 'kept');
  // its notes are on desks, as they are now: none are left to be moved there
  await put(join(kept, 'desks-moved.json'), '{}');
  const state = { ...openViewerState(kept), workspaceIcons: iconsByHand() };
  const origin = await startViewerIn(t, root, { state, herdr: { run, isQuick: true }, ...parts });
  const ask = askedBy((address, init) => fetch(`${origin}${address}`, { ...init, headers: { ...init.headers, Origin: origin } }));
  return async (request, told = {}, changeId) => {
    const { status, text } = await ask(request, JSON.parse(there(JSON.stringify(told))), changeId);
    return { status, text: text.replaceAll(root, '') };
  };
}

/**
 * The icons of the workspaces but for those the viewer picks at random (server/workspace-icons.js): there is nothing to compare
 * one with.
 * @returns {Pick<import('../server/viewer-state.js').ViewerState['workspaceIcons'], 'iconsOf' | 'setIcon'>}
 */
function iconsByHand() {
  /** @type {Map<string, string>} */
  const picked = new Map();
  return {
    async iconsOf(workspaces) {
      const icons = new Map();
      for (const { id, label, folder = '' } of workspaces) {
        const icon = splitTabIcon(label).icon ?? picked.get(folder);
        if (icon !== undefined) icons.set(id, icon);
      }
      return icons;
    },
    async setIcon(folder, icon) {
      if (icon === undefined) picked.delete(folder);
      else picked.set(folder, icon);
    },
  };
}

/**
 * The sessions, the desks and the files on the disk, as Claude Code and the viewer write them.
 * @param {Knows} knows
 * @param {{ claude: string, records: readonly { pid: number }[], there: (path: string) => string }} where — claude: Claude
 *   Code's folder; records: what it keeps of the sessions it runs
 */
async function layOut({ sessions = [], desks = [], files = {} }, { claude, records, there }) {
  for (const [path, text] of Object.entries(files)) await put(there(path), text);
  for (const { id, title, cwd = '', said, project, activeAt } of sessions) {
    await mkdir(there(cwd), { recursive: true });
    const entries = [{ type: 'custom-title', customTitle: title }, { type: 'system', subtype: 'note', cwd: there(cwd), entrypoint: 'cli' }, ...said];
    const lines = entries.map((entry, at) => JSON.stringify({ sessionId: id, uuid: `${id}-${at}`, timestamp: new Date(activeAt).toISOString(), ...entry }));
    const transcript = join(claude, 'projects', project, `${id}.jsonl`);
    await put(transcript, `${lines.join('\n')}\n`);
    await utimes(transcript, activeAt / 1000, activeAt / 1000);
  }
  for (const record of records) await put(join(claude, 'sessions', `${record.pid}.json`), JSON.stringify(record));
  for (const { name, folder, notes = [], pins = [], isBroken } of desks) {
    const desk = {
      name,
      notes: notes.map((text, at) => ({ id: `${name}-${at}`, text, at: written, shown: 'panel' })),
      pins: pins.map((path) => ({ path: there(path), at: written })),
      history: [],
    };
    await put(there(`${folder}/.desks/${name}.json`), isBroken ? '<<<<<<< HEAD' : JSON.stringify(desk));
  }
}

/** A file written, with the folders above it made. @param {string} path @param {string} text */
export async function put(path, text) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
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
  /** @type {{ pid: number, [told: string]: unknown }[]} */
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
      case 'pane send-text':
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
