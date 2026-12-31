// herdr as a viewer in memory knows it (memory-viewer.js): workspaces and their tabs, an agent or a shell in each, or no
// herdr at all. A test names them by their names; what the server makes of herdr for the page (server/herdr-view.js) is
// told from them.
import { commandNames, commandsAddress, readCommand } from '../public/model/herdr-commands.js';
import { onOneLine } from '../public/model/herdr.js';
import { statusOfTabs } from '../public/model/lamps.js';
import { paneAddress, sessionAddress } from '../public/model/page-address.js';
import { withIconUsed } from '../public/model/recent-icons.js';
import { splitTabIcon } from '../public/model/tab-icon.js';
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
 *   openedAt?: number | undefined,
 * }} TabKnown — what is in a tab; session: the one its agent runs; agent: the session's, else none — a shell; status: idle
 *   unless told; screen: what its terminal shows; side: the side conversation open in it beside its session, by its id;
 *   lamps: on unless told; isThroughGpt: whether its Claude Code answers through GPT, none where the viewer has no command
 *   for that; openedAt: when it was opened last in a page, ms, none for one not opened yet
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
 *   openedAt: number | undefined,
 * }} Tab — with one pane in it; activity: herdr's count of its agents' changes of state as this one changed last;
 *   isHidden: from the sidebar's list, until its agent changes state
 * @typedef {{ id: string, number: number, label: string, icon: string | undefined, group: string | undefined, isHidden: boolean, tabs: Tab[] }} Workspace
 *   — icon: the one picked by hand, which the server keeps for the workspace's folder
 */

/** @typedef {import('../public/model/herdr-commands.js').CommandName} CommandName */
/** @template {CommandName} Name @typedef {import('../public/model/herdr-commands.js').PartsOf<Name>} PartsOf */
/** @template {CommandName} Name @typedef {import('../public/model/herdr-commands.js').ReplyOf<Name>} ReplyOf */

/** The replies to a change made, and to those not made: of what is not there, a name left blank, a folder that is none. */
const done = /** @type {const} */ ({ ok: true });
const failed = /** @type {const} */ ({ ok: false, error: 'failed' });
const empty = /** @type {const} */ ({ ok: false, error: 'empty' });
const noFolder = /** @type {const} */ ({ ok: false, error: 'no-folder' });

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
  /** The icons put on tabs and workspaces last, the latest first. @type {readonly string[]} */
  let recentIcons = [];
  /** The sessions seen running in it, and where each ran last, by their ids. */
  /** @type {Map<string, { session: Running, place: import('../public/model/history.js').Place }>} */
  const ran = new Map();

  /** @param {string} label */
  const openWorkspace = (label) => {
    const number = nextNumber(workspaces);
    const group = groupNames.find((name) => groups[name]?.includes(label));
    /** @type {Workspace} */
    const workspace = { id: `w${number}`, number, label, icon: undefined, group, isHidden: false, tabs: [] };
    workspaces.push(workspace);
    return workspace;
  };
  /**
   * A tab for a workspace, under the next number there: the caller puts it in its place.
   * @param {Workspace} workspace @param {string | undefined} label — none: its number names it @param {TabKnown} inTab
   * @returns {Tab}
   */
  const newTab = ({ id, tabs }, label, { session, agent = session?.agent, status, folder = session?.cwd ?? '/home/ann', screen = '', side, lamps = 'on', isThroughGpt, openedAt }) => {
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
      openedAt,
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
   * @template {{ tab: string }} Parts
   * @template Outcome
   * @param {(place: { workspace: Workspace, tab: Tab }, parts: Parts) => Outcome} change — made to the tab asked of
   */
  const onTab = (change) => (/** @type {Parts} */ parts) => {
    const place = find((tab) => tab.id === parts.tab);
    return place === undefined ? failed : change(place, parts);
  };
  /**
   * @template {{ workspace: string }} Parts
   * @template Outcome
   * @param {(workspace: Workspace, parts: Parts) => Outcome} change — made to the workspace asked of
   */
  const onWorkspace = (change) => (/** @type {Parts} */ parts) => {
    const workspace = workspaces.find(({ id }) => id === parts.workspace);
    return workspace === undefined ? failed : change(workspace, parts);
  };
  /**
   * A thing given another name.
   * @param {string} name @param {(name: string) => void} give
   */
  const named = (name, give) => {
    const onLine = onOneLine(name);
    if (onLine === '') return empty;
    give(onLine);
    return done;
  };
  /** The emoji ahead of a name, unless it was there before, is one put on last. @param {string} name @param {string} [before] */
  const useIconOf = (name, before = '') => {
    const { icon } = splitTabIcon(name);
    if (icon !== undefined && icon !== splitTabIcon(before).icon) recentIcons = withIconUsed(recentIcons, icon);
  };
  /** A tab or a workspace given another name. @param {{ label: string }} one @param {string} label */
  const labelled = (one, label) =>
    named(label, (name) => {
      useIconOf(name, one.label);
      one.label = name;
    });
  /** What a new tab starts with, by the page's name for it: an agent by its command. @param {string} start @returns {TabKnown} */
  const startedWith = (start) => (start === 'shell' ? {} : { agent: start, screen: `$ ${start}` });
  /**
   * A new tab put beside the one it was asked from, and the reply: the page goes to it.
   * @param {Workspace} workspace @param {Tab} tab @param {Tab} opened
   */
  const openedBeside = ({ tabs }, tab, opened) => {
    tabs.splice(tabs.indexOf(tab) + 1, 0, opened);
    return { ...done, target: paneAddress(opened.pane) };
  };

  /** What does each command: at once, where a viewer waits for herdr. @type {{ [Name in CommandName]: (parts: PartsOf<Name>) => ReplyOf<Name> }} */
  const commands = {
    renameTab: onTab(({ tab }, { label }) => labelled(tab, label)),
    closeTab: onTab(({ workspace: { tabs }, tab }) => {
      tabs.splice(tabs.indexOf(tab), 1);
      return done;
    }),
    focusTab: onTab(() => done),
    // no plugins in it
    runTabAction: onTab(() => failed),
    moveTab: onTab(({ workspace: { tabs }, tab }, { place }) => moveTo(tabs, tab, place)),
    // its pane has a new id there
    moveTabToWorkspace: onTab(({ workspace: { tabs }, tab }, { workspace }) => {
      const other = workspaces.find(({ id }) => id === workspace);
      if (other === undefined) return failed;
      const moved = newTab(other, tab.label, tab);
      tabs.splice(tabs.indexOf(tab), 1);
      other.tabs.push(moved);
      return { ...done, panes: [{ from: tab.pane, to: moved.pane }] };
    }),
    setTabLamps: onTab(({ tab }, { lamps }) => {
      tab.lamps = lamps;
      return done;
    }),
    // in the folder of the tab it is asked from unless another is told
    createTab: onTab(({ workspace, tab }, { start, label, folder = tab.folder }) => {
      if (disk.kindAt(folder) !== 'folder') return noFolder;
      if (label !== undefined) useIconOf(label);
      return openedBeside(workspace, tab, newTab(workspace, label === undefined ? undefined : onOneLine(label), { ...startedWith(start), folder }));
    }),
    // the fork of its session is not told yet
    duplicateTab: onTab(({ workspace, tab }) => openedBeside(workspace, tab, newTab(workspace, copyName(tab.label, workspace.tabs), { agent: tab.agent, folder: tab.folder }))),
    // the conversation that ran last in a tab of its name goes on in it
    continueTab: onTab(({ workspace, tab }) => {
      const last = [...ran.values()].find(({ place }) => place.workspace === workspace.label && place.tab === tab.label && !place.open);
      if (last === undefined) return failed;
      Object.assign(tab, { session: last.session, agent: last.session.agent, status: 'idle' });
      return done;
    }),

    createWorkspace({ label, folder, start, create }) {
      const name = onOneLine(label);
      if (name === '') return empty;
      if (create) disk.makeFolder(folder);
      if (disk.kindAt(folder) !== 'folder') return noFolder;
      const workspace = openWorkspace(name);
      const tab = newTab(workspace, undefined, { ...startedWith(start), folder });
      workspace.tabs.push(tab);
      return { ...done, target: paneAddress(tab.pane) };
    },
    renameWorkspace: onWorkspace((workspace, { label }) => labelled(workspace, label)),
    setWorkspaceIcon: onWorkspace((workspace, { icon }) => {
      workspace.icon = icon ?? undefined;
      if (icon !== null) recentIcons = withIconUsed(recentIcons, icon);
      return done;
    }),
    closeWorkspace: onWorkspace((workspace) => {
      workspaces.splice(workspaces.indexOf(workspace), 1);
      return done;
    }),
    moveWorkspace: onWorkspace((workspace, { place }) => moveTo(workspaces, workspace, place)),
    hideWorkspace: onWorkspace((workspace) => {
      workspace.isHidden = true;
      return done;
    }),
    showWorkspace: onWorkspace((workspace) => {
      workspace.isHidden = false;
      return done;
    }),
    // a group is there as its first workspace is put in it; no group told, the workspace leaves its own
    groupWorkspace: onWorkspace((workspace, { group }) => {
      if (group === null) {
        workspace.group = undefined;
        return done;
      }
      return named(group, (name) => {
        workspace.group = name;
        if (!groupNames.includes(name)) groupNames.push(name);
      });
    }),
    renameGroup: ({ group, name: next }) =>
      named(next, (name) => {
        groupNames = groupNames.map((one) => (one === group ? name : one));
        for (const workspace of workspaces) if (workspace.group === group) workspace.group = name;
      }),
    moveGroup: ({ group, before }) => moveTo(groupNames, group, before === null ? groupNames.length : groupNames.indexOf(before)),

    hidePane({ pane }) {
      const hidden = find((tab) => tab.pane === pane)?.tab;
      if (hidden === undefined) return failed;
      hidden.isHidden = true;
      return done;
    },
    showHiddenPanes() {
      for (const { tabs } of workspaces) for (const tab of tabs) tab.isHidden = false;
      return done;
    },

    restartSession: ({ session }) => (find((tab) => tab.session?.id === session) === undefined ? failed : done),
    exitSession({ session }) {
      const running = find((tab) => tab.session?.id === session);
      if (running === undefined) return failed;
      Object.assign(running.tab, shell);
      return done;
    },
    // in a new tab, named as the one the session ran in
    reopenSession({ session }) {
      const last = ran.get(session);
      const workspace = workspaces.find(({ label }) => label === last?.place.workspace);
      if (last === undefined || workspace === undefined) return failed;
      workspace.tabs.push(newTab(workspace, last.place.tab, { session: last.session }));
      return { ...done, target: sessionAddress(session) };
    },
  };
  /** @type {<Name extends CommandName>(name: Name, parts: PartsOf<Name>) => ReplyOf<Name>} */
  const carryOut = (name, parts) => commands[name](parts);
  /** The reply to a command, read as the server reads it (server/api/herdr.js: carryOut). @param {CommandName} name @returns {Reply} */
  const replyTo = (name) => ({ body }) => {
    const asked = readCommand(name, body);
    return asked !== undefined && 'parts' in asked ? carryOut(asked.name, asked.parts) : undefined;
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
        ...(recentIcons.length === 0 ? {} : { recentIcons }),
        ...(listed.length === 0 ? {} : { groups: listed }),
        workspaces: workspaces.map((workspace) => {
          const { id, number, label, group, isHidden, tabs } = workspace;
          const icon = iconOf(workspace);
          return {
            id,
            number,
            label,
            ...(icon === undefined ? {} : { icon }),
            ...(group === undefined ? {} : { group }),
            ...(isHidden ? { hidden: true } : {}),
            status: statusOfTabs(tabs.map(shownTab)),
            activeTab: tabs[0]?.id,
            tabs: tabs.map(shownTab),
          };
        }),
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
      const iconed = Object.entries(sessions).map(([id, label]) => {
        const workspace = workspaces.find((one) => one.label === label);
        return [id, workspace === undefined ? undefined : iconOf(workspace)];
      });
      return { herdr: known !== undefined, sessions, icons: Object.fromEntries(iconed.filter(([, icon]) => icon !== undefined)) };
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
    /** When its tabs were opened last, by their ids: the viewer keeps that. */
    lastOpened: () => Object.fromEntries(workspaces.flatMap(({ tabs }) => tabs.flatMap(({ id, openedAt }) => (openedAt === undefined ? [] : [[id, openedAt]])))),
    /** A tab is opened in a page. @param {string} id @param {number} at — ms */
    isOpened(id, at) {
      const tab = find((one) => one.id === id)?.tab;
      if (tab !== undefined) tab.openedAt = Math.max(at, tab.openedAt ?? 0);
    },
    /** The tab that a session runs in is named, if it runs in one. @param {string} session @param {string} name */
    nameTabOf(session, name) {
      const tab = find((one) => one.session?.id === session)?.tab;
      if (tab !== undefined) tab.label = name;
    },
    /** What a pane's terminal shows. @param {string | null} pane */
    screenOf: (pane) => find((tab) => tab.pane === pane)?.tab.screen,
    /** A tab's id by its name. @param {string} name */
    tabIdOf: (name) => tabNamed(name).id,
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
    replies: {
      ...Object.fromEntries(commandNames.map((name) => [`POST ${commandsAddress}${name}`, replyTo(name)])),
      // a side conversation, put away in the terminal it is open in beside its session
      'POST /api/side/archive': ofSession((session) => {
        const beside = find((tab) => tab.side === session);
        if (beside === undefined) return { ok: false, error: known === undefined ? 'herdr-missing' : 'offline' };
        beside.tab.side = undefined;
        return done;
      }),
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

/** A workspace's icon, none where the server picks one at random. @param {Workspace} workspace */
function iconOf({ label, icon }) {
  return splitTabIcon(label).icon ?? icon;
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
 * @param {T[]} list @param {T} one @param {number} place — between them as they stand, 0 before the first
 */
function moveTo(list, one, place) {
  const from = list.indexOf(one);
  list.splice(from, 1);
  list.splice(place > from ? place - 1 : place, 0, one);
  return done;
}
