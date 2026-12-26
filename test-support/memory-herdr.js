// herdr as a viewer in memory knows it (memory-viewer.js): workspaces and their tabs, an agent or a shell in each, or no
// herdr at all. A test names them by their names; what the server makes of herdr for the page (server/herdr-view.js) is
// told from them.
import { onOneLine } from '../public/model/herdr.js';
import { statusOfTabs } from '../public/model/lamps.js';
import { ofSession } from './memory-line.js';

/**
 * @typedef {import('./memory-line.js').Reply} Reply
 * @typedef {import('../public/model/herdr.js').AgentStatus} AgentStatus
 * @typedef {{ id: string, title: string | undefined, cwd: string | undefined, agent: string }} Running — a session
 * @typedef {{
 *   session?: Running | undefined,
 *   agent?: string | undefined,
 *   status?: AgentStatus,
 *   folder?: string,
 *   screen?: string,
 *   side?: string | undefined,
 *   lamps?: 'on' | 'off',
 *   isThroughGpt?: boolean | undefined,
 * }} TabKnown — what is in a tab; session: the one its agent runs; agent: the session's, else none — a shell; status: idle
 *   unless told; screen: what its terminal shows; side: the side conversation open in it beside its session, by its id;
 *   lamps: on unless told; isThroughGpt: whether its Claude Code answers through GPT, none where the viewer has no command
 *   for that
 * @typedef {Readonly<Record<string, Readonly<Record<string, TabKnown>>>>} Workspaces — by their names, their tabs by theirs
 * @typedef {{
 *   id: string,
 *   number: number,
 *   label: string,
 *   pane: string,
 *   folder: string,
 *   session: Running | undefined,
 *   agent: string | undefined,
 *   status: AgentStatus,
 *   activity: number,
 *   lamps: 'on' | 'off',
 *   screen: string,
 *   side: string | undefined,
 *   isThroughGpt: boolean | undefined,
 *   isHidden: boolean,
 * }} Tab — with one pane in it; activity: herdr's count of its agents' changes of state as this one changed last;
 *   isHidden: from the sidebar's list, until its agent changes state
 * @typedef {import('./memory-line.js').Asked['body']} Told
 * @typedef {{ id: string, number: number, label: string, group: string | undefined, isHidden: boolean, tabs: Tab[] }} Workspace
 */

/** The replies to a change made, and to those not made: of what is not there, a name left blank, a folder that is none. */
const done = { ok: true };
const failed = { ok: false, error: 'failed' };
const empty = { ok: false, error: 'empty' };
const noFolder = { ok: false, error: 'no-folder' };

/** What a new tab can start with. */
const starts = ['shell', 'claude', 'claude-gpt', 'codex', 'agy'];

/** What is in a tab once its agent has quit. */
const shell = { session: undefined, agent: undefined, status: /** @type {const} */ ('unknown') };

/**
 * @param {Workspaces | undefined} known — none: herdr is not there
 * @param {{
 *   groups: Readonly<Record<string, readonly string[]>>,
 *   disk: ReturnType<typeof import('./memory-disk.js').createMemoryDisk>,
 *   now: () => number,
 * }} parts — groups: the workspaces of each group, by its name; disk: of the computer it runs on
 */
export function createMemoryHerdr(known, { groups, disk, now }) {
  /** How many changes of its agents' state herdr has counted. */
  let counted = 0;
  /** @type {Workspace[]} */
  const workspaces = [];
  /** The groups of the workspaces, in the order they are listed. */
  let groupNames = Object.keys(groups);
  /** The sessions seen running in it, and where each ran last, by their ids. */
  /** @type {Map<string, { session: Running, place: import('../public/model/history.js').Place }>} */
  const ran = new Map();

  /** @param {string} label */
  const openWorkspace = (label) => {
    const number = nextNumber(workspaces);
    const group = groupNames.find((name) => groups[name]?.includes(label));
    /** @type {Workspace} */
    const workspace = { id: `w${number}`, number, label, group, isHidden: false, tabs: [] };
    workspaces.push(workspace);
    return workspace;
  };
  /**
   * A tab for a workspace, under the next number there: the caller puts it in its place.
   * @param {Workspace} workspace @param {string | undefined} label — none: its number names it @param {TabKnown} inTab
   * @returns {Tab}
   */
  const newTab = ({ id, tabs }, label, { session, agent = session?.agent, status, folder = session?.cwd ?? '/home/ann', screen = '', side, lamps = 'on', isThroughGpt }) => {
    counted += 1;
    const number = nextNumber(tabs);
    return {
      id: `${id}:t${number}`,
      number,
      label: label ?? String(number),
      pane: `${id}:p${number}`,
      folder,
      session,
      agent,
      status: status ?? (agent === undefined ? 'unknown' : 'idle'),
      activity: counted,
      lamps,
      screen,
      side,
      isThroughGpt,
      isHidden: false,
    };
  };
  for (const [name, tabs] of Object.entries(known ?? {})) {
    const workspace = openWorkspace(name);
    for (const [label, inTab] of Object.entries(tabs)) workspace.tabs.push(newTab(workspace, label, inTab));
    for (const { folder } of workspace.tabs) disk.makeFolder(folder);
  }
  /** Where its sessions run now noted: the history tells them once they run there no more. */
  const look = () => {
    for (const one of ran.values()) one.place = { ...one.place, open: false };
    for (const { label: workspace, tabs } of workspaces) {
      for (const { label: tab, pane: terminal, folder, session, isThroughGpt } of tabs) {
        if (session === undefined) continue;
        const seen = { firstSeen: ran.get(session.id)?.place.firstSeen ?? now(), lastSeen: now() };
        const launcher = isThroughGpt === undefined ? {} : { claudeGpt: isThroughGpt };
        ran.set(session.id, { session, place: { workspace, ...launcher, tab, earlierTabs: [], terminal, folder, ...seen, open: true, note: undefined } });
      }
    }
  };

  /** @param {(tab: Tab) => boolean} isIt */
  const find = (isIt) => workspaces.flatMap((workspace) => workspace.tabs.map((tab) => ({ workspace, tab }))).find(({ tab }) => isIt(tab));
  /** @param {string} name */
  const tabNamed = (name) => {
    const found = find((tab) => tab.label === name);
    if (found === undefined) throw new Error(`herdr has no tab "${name}"`);
    return found.tab;
  };
  /**
   * @param {(place: { workspace: Workspace, tab: Tab }, told: Told) => object | undefined} change — made to the tab asked
   *   of, and the reply
   * @returns {Reply}
   */
  const onTab = (change) => ({ body }) => {
    if (typeof body.tab !== 'string') return undefined;
    const place = find((tab) => tab.id === body.tab);
    return place === undefined ? failed : change(place, body);
  };
  /**
   * @param {(workspace: Workspace, told: Told) => object | undefined} change — made to the workspace asked of, and the reply
   * @returns {Reply}
   */
  const onWorkspace = (change) => ({ body }) => {
    if (typeof body.workspace !== 'string') return undefined;
    const workspace = workspaces.find(({ id }) => id === body.workspace);
    return workspace === undefined ? failed : change(workspace, body);
  };
  /**
   * A thing given another name.
   * @param {unknown} name @param {(name: string) => void} give
   */
  const named = (name, give) => {
    if (typeof name !== 'string') return undefined;
    const onLine = onOneLine(name);
    if (onLine === '') return empty;
    give(onLine);
    return done;
  };
  /** What a new tab starts with, by the page's name for it: an agent by its command. @param {string} start @returns {TabKnown} */
  const startedWith = (start) => (start === 'shell' ? {} : { agent: start, screen: `$ ${start}` });
  /**
   * A new tab put beside the one it was asked from, and the reply: the page goes to it.
   * @param {Workspace} workspace @param {Tab} tab @param {Tab} opened
   */
  const openedBeside = ({ tabs }, tab, opened) => {
    tabs.splice(tabs.indexOf(tab) + 1, 0, opened);
    return { ...done, target: `#/pane/${opened.pane}` };
  };

  return {
    /** @returns {import('../public/model/herdr.js').HerdrLayout} */
    layout() {
      const listed = groupNames.filter((name) => workspaces.some(({ group }) => group === name));
      return {
        herdr: known !== undefined,
        // where a tab runs agy, or Claude Code through GPT, the viewer has a command to start it
        ...(workspaces.some(({ tabs }) => tabs.some(({ agent }) => agent === 'agy')) ? { agy: true } : {}),
        ...(workspaces.some(({ tabs }) => tabs.some(({ isThroughGpt }) => isThroughGpt !== undefined)) ? { claudeGpt: true } : {}),
        ...(listed.length === 0 ? {} : { groups: listed }),
        workspaces: workspaces.map(({ id, number, label, group, isHidden, tabs }) => ({
          id,
          number,
          label,
          ...(group === undefined ? {} : { group }),
          ...(isHidden ? { hidden: true } : {}),
          status: statusOfTabs(tabs.map(shownTab)),
          activeTab: tabs[0]?.id,
          tabs: tabs.map(shownTab),
        })),
      };
    },
    /**
     * The workspace of each session listed: the one it ran in last, or the only one with a tab in its folder.
     * @param {readonly { id: string, cwd: string | undefined }[]} listed
     */
    workspaces(listed) {
      look();
      /** @param {string | undefined} folder */
      const only = (folder) => {
        const found = workspaces.filter(({ tabs }) => tabs.some((tab) => tab.folder === folder));
        return found.length === 1 ? found[0]?.label : undefined;
      };
      const sessions = Object.fromEntries(listed.map(({ id, cwd }) => [id, ran.get(id)?.place.workspace ?? only(cwd)]));
      return { herdr: known !== undefined, sessions, icons: {} };
    },
    /** Where each session ran, and since when no more: of one that runs that is not told. @returns {import('../public/model/history.js').History} */
    history() {
      look();
      return Object.fromEntries([...ran].map(([id, { place }]) => [id, place.open ? { ...place, lastSeen: undefined } : place]));
    },
    /** What the box of a session is told of its terminal. @param {string} id @returns {import('../public/model/composer.js').LiveState} */
    liveState(id) {
      if (known === undefined) return { state: 'herdr-missing' };
      const running = find((tab) => tab.session?.id === id || tab.side === id)?.tab;
      if (running === undefined) return { state: 'offline' };
      return { state: 'live', status: running.status === 'working' ? 'busy' : 'idle', pane: running.pane, dialog: undefined, queued: [] };
    },
    /** What a pane's terminal shows. @param {string | null} pane */
    screenOf: (pane) => find((tab) => tab.pane === pane)?.tab.screen,
    /** A tab's pane, and herdr's count as its agent changed last. @param {string} name */
    paneOf(name) {
      const { pane, activity } = tabNamed(name);
      return { pane, count: activity };
    },
    /** What goes on in a tab changes. @param {string} name @param {TabKnown} next */
    change(name, next) {
      const tab = tabNamed(name);
      if (next.status !== undefined && next.status !== tab.status) {
        counted += 1;
        tab.activity = counted;
        tab.isHidden = false;
      }
      Object.assign(tab, next.session === undefined ? {} : { agent: next.session.agent }, next);
    },
    /** What the page asks of herdr, by the request: done, and replied to as the server replies. @type {Record<string, Reply>} */
    commands: {
      'POST /api/tab/rename': onTab(({ tab }, { label }) => named(label, (name) => void (tab.label = name))),
      'POST /api/tab/focus': onTab(() => done),
      'POST /api/tab/close': onTab(({ workspace: { tabs }, tab }) => {
        tabs.splice(tabs.indexOf(tab), 1);
        return done;
      }),
      'POST /api/tab/lamps': onTab(({ tab }, { lamps }) => {
        if (lamps !== 'on' && lamps !== 'off') return undefined;
        tab.lamps = lamps;
        return done;
      }),
      'POST /api/tab/move': onTab(({ workspace: { tabs }, tab }, { place }) => moveTo(tabs, tab, place)),
      // its pane has a new id there
      'POST /api/tab/to-workspace': onTab(({ workspace: { tabs }, tab }, { workspace: id }) => {
        if (typeof id !== 'string') return undefined;
        const other = workspaces.find((one) => one.id === id);
        if (other === undefined) return failed;
        const moved = newTab(other, tab.label, tab);
        tabs.splice(tabs.indexOf(tab), 1);
        other.tabs.push(moved);
        return { ...done, panes: [{ from: tab.pane, to: moved.pane }] };
      }),
      // in the folder of the tab it is asked from unless another is told
      'POST /api/tab/new': onTab(({ workspace, tab }, { start, label, folder }) => {
        if (typeof start !== 'string' || !starts.includes(start)) return undefined;
        const into = folder === undefined ? tab.folder : String(folder);
        if (disk.kindAt(into) !== 'folder') return noFolder;
        return openedBeside(workspace, tab, newTab(workspace, typeof label === 'string' ? onOneLine(label) : undefined, { ...startedWith(start), folder: into }));
      }),
      // the fork of its session is not told yet
      'POST /api/tab/duplicate': onTab(({ workspace, tab }) =>
        openedBeside(workspace, tab, newTab(workspace, copyName(tab.label, workspace.tabs), { agent: tab.agent, folder: tab.folder })),
      ),
      // the conversation that ran last in a tab of its name goes on in it
      'POST /api/tab/continue': onTab(({ workspace, tab }) => {
        const last = [...ran.values()].find(({ place }) => place.workspace === workspace.label && place.tab === tab.label && !place.open);
        if (last === undefined) return failed;
        Object.assign(tab, { session: last.session, agent: last.session.agent, status: 'idle' });
        return done;
      }),
      'POST /api/session/restart': ofSession((session) => (find((tab) => tab.session?.id === session) === undefined ? failed : done)),
      'POST /api/session/exit': ofSession((session) => {
        const running = find((tab) => tab.session?.id === session);
        if (running === undefined) return failed;
        Object.assign(running.tab, shell);
        return done;
      }),
      // a side conversation, put away in the terminal it is open in beside its session
      'POST /api/side/archive': ofSession((session) => {
        const beside = find((tab) => tab.side === session);
        if (beside === undefined) return { ok: false, error: known === undefined ? 'herdr-missing' : 'offline' };
        beside.tab.side = undefined;
        return done;
      }),
      // in a new tab, named as the one the session ran in
      'POST /api/history/reopen': ofSession((session) => {
        const last = ran.get(session);
        const workspace = workspaces.find(({ label }) => label === last?.place.workspace);
        if (last === undefined || workspace === undefined) return failed;
        workspace.tabs.push(newTab(workspace, last.place.tab, { session: last.session }));
        return { ...done, target: `#/${session}` };
      }),
      'POST /api/workspace/new': ({ body: { label, folder, start, create } }) => {
        if (typeof label !== 'string' || typeof folder !== 'string' || typeof start !== 'string' || !starts.includes(start)) return undefined;
        const name = onOneLine(label);
        if (name === '') return empty;
        if (create === true) disk.makeFolder(folder);
        if (disk.kindAt(folder) !== 'folder') return noFolder;
        const workspace = openWorkspace(name);
        const tab = newTab(workspace, undefined, { ...startedWith(start), folder });
        workspace.tabs.push(tab);
        return { ...done, target: `#/pane/${tab.pane}` };
      },
      'POST /api/workspace/rename': onWorkspace((workspace, { label }) => named(label, (name) => void (workspace.label = name))),
      'POST /api/workspace/close': onWorkspace((workspace) => {
        workspaces.splice(workspaces.indexOf(workspace), 1);
        return done;
      }),
      'POST /api/workspace/move': onWorkspace((workspace, { place }) => moveTo(workspaces, workspace, place)),
      'POST /api/workspace/hide': onWorkspace((workspace) => {
        workspace.isHidden = true;
        return done;
      }),
      'POST /api/workspace/show': onWorkspace((workspace) => {
        workspace.isHidden = false;
        return done;
      }),
      // a group is there as its first workspace is put in it; no group told, the workspace leaves its own
      'POST /api/workspace/group': onWorkspace((workspace, { group }) => {
        if (group !== null) {
          return named(group, (name) => {
            workspace.group = name;
            if (!groupNames.includes(name)) groupNames.push(name);
          });
        }
        workspace.group = undefined;
        return done;
      }),
      'POST /api/workspace-group/rename': ({ body: { group, name: next } }) => {
        if (typeof group !== 'string') return undefined;
        return named(next, (name) => {
          groupNames = groupNames.map((one) => (one === group ? name : one));
          for (const workspace of workspaces) if (workspace.group === group) workspace.group = name;
        });
      },
      'POST /api/workspace-group/move': ({ body: { group, before } }) => {
        if (typeof group !== 'string') return undefined;
        if (before !== null && typeof before !== 'string') return undefined;
        return moveTo(groupNames, group, before === null ? groupNames.length : groupNames.indexOf(before));
      },
      'POST /api/herdr/hide': ({ body: { pane } }) => {
        if (typeof pane !== 'string') return undefined;
        const hidden = find((tab) => tab.pane === pane)?.tab;
        if (hidden === undefined) return failed;
        hidden.isHidden = true;
        return done;
      },
      'POST /api/herdr/show': () => {
        for (const { tabs } of workspaces) for (const tab of tabs) tab.isHidden = false;
        return done;
      },
    },
  };
}

/** A tab as herdr's layout tells it. @param {Tab} tab @returns {import('../public/model/herdr.js').HerdrTab} */
function shownTab({ id, number, label, pane, folder, session, agent, status, activity, lamps, side, isHidden }) {
  /** @type {import('../public/model/herdr.js').HerdrPane} */
  const shownPane = {
    id: pane,
    agent,
    status,
    title: session?.title,
    session: session?.id,
    size: { cols: 100, rows: 30 },
    activity: agent === undefined ? undefined : activity,
    ...(side === undefined ? {} : { side }),
    ...(isHidden ? { hidden: true } : {}),
  };
  return { id, number, label, status, folder, ...(lamps === 'off' ? { lamps } : {}), panes: [shownPane] };
}

/** The number of the next one beside those there: none is given twice while its holder is open. @param {readonly { number: number }[]} open */
function nextNumber(open) {
  return Math.max(0, ...open.map(({ number }) => number)) + 1;
}

/**
 * The name of a copy of a tab: "tests::1", the first number free among the tabs beside it (server/herdr-view.js: copyName).
 * @param {string} label @param {readonly { label: string }[]} beside
 */
function copyName(label, beside) {
  const [base] = label.split('::');
  let number = 1;
  while (beside.some((tab) => tab.label === `${base}::${number}`)) number += 1;
  return `${base}::${number}`;
}

/**
 * One of a list put at another place in it, and the reply.
 * @template T
 * @param {T[]} list @param {T} one @param {unknown} place — between them as they stand, 0 before the first
 */
function moveTo(list, one, place) {
  if (typeof place !== 'number') return undefined;
  const from = list.indexOf(one);
  list.splice(from, 1);
  list.splice(place > from ? place - 1 : place, 0, one);
  return done;
}
