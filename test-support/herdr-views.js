// herdr's views under test, the sidebar and the tab bar, over a workspace made up for them, in a page of their own
// (around-view.js). What they ask for is recorded, and done unless a test says otherwise.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { pageAround } from './around-view.js';

export const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
export const { createHerdrSidebar } = await import('../public/view/herdr-sidebar.js');
export const { createTabBar } = await import('../public/view/tab-bar.js');
const { markHiddenGroups } = await import('../public/model/group-filter.js');
const { withTabLampsOff } = await import('../public/model/lamps.js');
/** The page around the views: what is open over it, the presses and the Escapes of its user. */
export const page = pageAround(window);
// jsdom lays nothing out, so it has no scrolling; the tab bar scrolls the open tab into view
window.HTMLElement.prototype.scrollIntoView = () => undefined;
// nor media queries; the icon picker paints every emoji in the page's theme as it opens
window.matchMedia = () => /** @type {MediaQueryList} */ (/** @type {unknown} */ ({ matches: false }));

/**
 * @param {Partial<import('../public/model/herdr.js').HerdrPane> & { id: string }} pane
 * @returns {import('../public/model/herdr.js').HerdrPane}
 */
export const paneOf = (pane) => ({ agent: 'claude', status: 'idle', title: undefined, session: undefined, size: undefined, activity: undefined, ...pane });

/** The workspace web: a tab left unnamed (herdr names it by its number), a named one with Codex, one with no title yet. */
export const web = {
  id: 'w2',
  number: 2,
  label: 'web',
  status: /** @type {const} */ ('idle'),
  activeTab: 'w2:t1',
  tabs: [
    { id: 'w2:t1', number: 1, label: '1', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p1', title: 'Fix the flaky checkout test', session: 's1', activity: 5 })] },
    { id: 'w2:t2', number: 2, label: 'node-24', status: /** @type {const} */ ('working'), panes: [paneOf({ id: 'w2:p2', agent: 'codex', title: 'Upgrade to Node 24', activity: 9 })] },
    { id: 'w2:t3', number: 3, label: 'notes', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p3', session: 's3', activity: 1 })] },
  ],
};

/** A sidebar nobody opens a workspace from. @type {import('../public/view/herdr-sidebar.js').SidebarActions} */
export const noActions = { createWorkspace: async () => ({ ok: false, error: 'failed' }), open: () => undefined, folders: () => [], foldersThere: async (folders) => folders, foldersOnDisk: async () => [], separator: () => '/', renameWorkspace: async () => ({ ok: false, error: 'failed' }), closeWorkspace: async () => ({ ok: false, error: 'failed' }), hideWorkspace: async () => ({ ok: false, error: 'failed' }), showWorkspace: async () => ({ ok: false, error: 'failed' }), setWorkspaceIcon: async () => ({ ok: false, error: 'failed' }), iconTags: async () => ({}), renameTab: async () => ({ ok: false, error: 'failed' }), closeTab: async () => ({ ok: false, error: 'failed' }), hidePane: async () => ({ ok: false, error: 'failed' }), showHidden: async () => ({ ok: false, error: 'failed' }), keptLit: () => false, keepLit: () => undefined, sessionOrder: { value: () => 'lamps', choose: () => undefined }, groupsShown: { value: () => ({ kind: 'all' }), choose: () => undefined }, recentIcons: () => [], recentTabs: () => [], moveToWorkspace: async () => ({ ok: false, error: 'failed' }), moveWorkspace: async () => ({ ok: false, error: 'failed' }), groupWorkspace: async () => ({ ok: false, error: 'failed' }), renameGroup: async () => ({ ok: false, error: 'failed' }), moveGroup: async () => ({ ok: false, error: 'failed' }), elementAt: () => undefined };

/** Whether what a selector finds is there and shown. @param {ParentNode} view @param {string} selector */
export const shownIn = (view, selector) => {
  const found = view.querySelector(selector);
  return found instanceof window.HTMLElement && !found.hidden;
};

/**
 * What Escapes leave shown, one after another — and how many of them found nothing to close: the page would have stopped
 * the agent, or put its side panel away.
 * @param {number} times
 * @param {() => Record<string, unknown>} shown
 */
export function escapes(times, shown) {
  const before = page.agentStopped();
  const seen = Array.from({ length: times }, () => {
    page.escape();
    return shown();
  });
  return { seen, leftToPage: page.agentStopped() - before };
}

/** Lucide's icons a test picks from, with the words they are found by. */
export const lucideTags = { star: ['favorite'], wallet: ['money', 'finance'], coins: ['finance'] };

/**
 * web after its tabs were dragged about: herdr keeps the number a tab was opened with, and names one nobody named by its
 * place — the unnamed tab 1 is second, so "2".
 */
export const moved = {
  ...web,
  tabs: [
    { id: 'w2:t6', number: 6, label: 'main', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p6', session: 's6', activity: 2 })] },
    { id: 'w2:t1', number: 1, label: '2', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p1', title: 'Fix the flaky checkout test', session: 's1', activity: 5 })] },
  ],
};

/**
 * The tab bar above a session of web — s1, the unnamed tab 1, unless told — with naming, closing, opening tabs, the
 * workspace's naming and icon, the agents kept lit, and the addresses it goes to recorded; each succeeds, a new tab
 * opens as w2:p9.
 * @param {string} [session]
 * @param {import('../public/model/herdr.js').HerdrWorkspace} [workspace]
 * @param {{ copies: boolean, corner?: HTMLElement, recent?: readonly string[], elementAt?: (x: number, y: number) => Element | undefined, folders?: readonly string[], foldersThere?: boolean, lampsTurn?: boolean, renames?: boolean, closes?: boolean }} [herdr]
 *   - copies: herdr opens a tab's copy, as w2:p8; it does unless told; corner: what stands at the bar's end; recent: the
 *   icons put on tabs and workspaces last — none, unless told; elementAt: what the page shows at a point — nothing, unless
 *   told; folders: the folders worked in — none, unless told; foldersThere: whether a folder asked of a new tab is there
 *   — it is, unless told; lampsTurn: whether a tab's lamps turn off and on as asked — they do, unless told; renames:
 *   whether herdr renames a tab — it does, unless told; closes: whether it closes one — it does, unless told
 */
export function barAboveSession(session = 's1', workspace = web, { copies, corner = document.createElement('div'), recent = [], elementAt = () => undefined, folders = [], foldersThere = true, lampsTurn = true, renames = true, closes = true } = { copies: true }) {
  /** @type {(string | undefined)[][]} */
  const asked = [];
  /** The panes whose agents are kept lit. */
  const kept = new Set();
  const bar = createTabBar({
    keptLit: (pane) => kept.has(pane.id),
    keepLit: (pane) => {
      asked.push(['keep', pane.id]);
      if (kept.has(pane.id)) kept.delete(pane.id);
      else kept.add(pane.id);
    },
    open: (target) => {
      asked.push(['open', target]);
    },
    create: async (beside, start, label, folder) => {
      asked.push(['create', beside, start, label, ...(folder === undefined ? [] : [folder])]);
      return folder === undefined || foldersThere ? { ok: true, target: '#/pane/w2:p9' } : { ok: false, error: 'no-folder' };
    },
    folders: () => folders,
    foldersThere: async (known) => known,
    foldersOnDisk: async () => [],
    separator: () => '/',
    duplicate: async (tab) => {
      asked.push(['duplicate', tab]);
      return copies ? { ok: true, target: '#/pane/w2:p8' } : { ok: false, error: 'failed' };
    },
    rename: async (tab, label) => {
      asked.push(['rename', tab, label]);
      return renames ? { ok: true } : { ok: false, error: 'failed' };
    },
    close: async (tab) => {
      asked.push(['close', tab]);
      return closes ? { ok: true } : { ok: false, error: 'failed' };
    },
    setLamps: async (tab, lamps) => {
      asked.push(['lamps', tab, lamps]);
      return lampsTurn ? { ok: true } : { ok: false, error: 'failed' };
    },
    move: async (tab, place) => {
      asked.push(['move', tab, String(place)]);
      return { ok: true };
    },
    moveToWorkspace: async (tab, workspace) => {
      asked.push(['to workspace', tab, workspace]);
      return { ok: true };
    },
    elementAt,
    renameWorkspace: async (id, label) => {
      asked.push(['rename workspace', id, label]);
      return { ok: true };
    },
    setWorkspaceIcon: async (id, icon) => {
      asked.push(['icon', id, icon ?? 'none']);
      return { ok: true };
    },
    iconTags: async () => lucideTags,
    corner,
    recentIcons: () => recent,
  }, page.overlays);
  window.document.body.append(bar.element);
  bar.render({ herdr: true, workspaces: [workspace] }, { kind: 'session', id: session }, new Map());
  /** @param {string} selector */
  const click = (selector) => {
    const button = bar.element.querySelector(selector);
    assert.ok(button instanceof window.HTMLElement, `no ${selector}`);
    button.click();
  };
  return { bar, asked, click };
}

/** Lets the bar's awaited calls finish. */
export const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** web with its first tab named so, its session's id a real one's. @param {string} label */
export const webWithIdOf = (label) => ({
  ...web,
  tabs: [{ id: 'w2:t1', number: 1, label, status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p1', session: '7d4e1b20-2222-4333-8444-955566667777' })] }, ...web.tabs.slice(1)],
});

/** web with the lamps of its tab notes off, as the page draws it, and its agent at work. */
export const webNotesUnlit = withTabLampsOff({
  herdr: true,
  workspaces: [{ ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t3' ? { ...tab, lamps: 'off', status: 'working', panes: [paneOf({ id: 'w2:p3', session: 's3', status: 'working', activity: 1 })] } : tab)) }],
});

/**
 * A sidebar whose changes to workspaces and tabs are recorded and done.
 * @returns {{ element: HTMLElement, sidebar: ReturnType<typeof createHerdrSidebar>, changes: string[][] }}
 */
export function changingSidebar() {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  /** @type {string[][]} */
  const changes = [];
  const done = (/** @type {string[]} */ change) => {
    changes.push(change);
    return Promise.resolve(/** @type {const} */ ({ ok: true }));
  };
  const sidebar = createHerdrSidebar(element, {
    ...noActions,
    renameWorkspace: (workspace, label) => done(['rename workspace', workspace, label]),
    closeWorkspace: (workspace) => done(['close workspace', workspace]),
    hideWorkspace: (workspace) => done(['hide workspace', workspace]),
    showWorkspace: (workspace) => done(['show workspace', workspace]),
    setWorkspaceIcon: (workspace, icon) => done(['icon', workspace, icon ?? 'none']),
    iconTags: async () => lucideTags,
    renameTab: (tab, label) => done(['rename tab', tab, label]),
    closeTab: (tab) => done(['close tab', tab]),
    hidePane: (pane) => done(['hide', pane]),
    showHidden: () => done(['show hidden']),
  }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  return { element, sidebar, changes };
}

/**
 * @param {HTMLElement} element
 * @param {string} selector
 */
export function pressIn(element, selector) {
  const button = element.querySelector(selector);
  assert.ok(button instanceof window.HTMLElement, selector);
  button.click();
}

/**
 * Names what is in the box and presses Enter.
 * @param {HTMLElement} element
 * @param {string} name
 */
export function nameIn(element, name) {
  const box = element.querySelector('input.herdr-row-name');
  assert.ok(box instanceof window.HTMLInputElement);
  const before = box.value;
  box.value = name;
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  return before;
}

/** A click on a row, as a finger or a mouse makes it; whether the page stayed where it was. */
export const clickOn = (/** @type {HTMLElement} */ element, /** @type {string} */ selector) => {
  const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  element.querySelector(selector)?.dispatchEvent(click);
  return click.defaultPrevented;
};

/** The workspace web with an icon of its own, ahead of its name. */
export const webWithIcon = { ...web, label: '🐙 web', icon: '🐙' };

/** A workspace of five tabs, every other one outside the folder the lists are narrowed to; each named by its letter. */
export const narrowedShop = {
  ...web,
  id: 'w7',
  label: 'shop',
  tabs: ['a', 'b', 'c', 'd', 'e'].map((name, at) => ({ id: `w7:${name}`, number: at + 1, label: name, status: /** @type {const} */ ('idle'), ...(at % 2 === 0 ? {} : { outside: /** @type {const} */ (true) }), panes: [paneOf({ id: `w7:p${name}`, session: `s-${name}`, activity: at })] })),
};

/** Workspaces in groups — notes in none, api and web in Work, trips in Home — with what the sidebar asks to change recorded, and the groups chosen to be shown. */
export function groupedSidebar() {
  const element = window.document.createElement('div');
  window.document.body.replaceChildren(element);
  /** @type {(string | number | undefined)[][]} */
  const changes = [];
  /** @param {(string | number | undefined)[]} change @returns {Promise<import('../public/model/herdr-commands.js').Done>} */
  const done = async (...change) => {
    changes.push(change);
    return { ok: true };
  };
  /** @type {import('../public/model/group-filter.js').GroupsShown} */
  let shown = { kind: 'all' };
  const groupsShown = {
    value: () => shown,
    /** @param {import('../public/model/group-filter.js').GroupsShown} next */
    choose: (next) => {
      shown = next;
      draw();
    },
  };
  const sidebar = createHerdrSidebar(element, { ...noActions, groupsShown, moveWorkspace: (id, place) => done('move', id, place), groupWorkspace: (id, group) => done('group', id, group), renameGroup: (name, to) => done('rename group', name, to), moveGroup: (name, before) => done('move group', name, before) }, page.overlays);
  /** @param {string} id @param {string} [group] */
  const workspace = (id, group) => ({ ...web, id, label: id, ...(group === undefined ? {} : { group }), tabs: [{ id: `${id}:t1`, number: 1, label: 'one', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: `${id}:p1` })] }] });
  const layout = { herdr: true, groups: ['Home', 'Work'], workspaces: [workspace('api', 'Work'), workspace('notes'), workspace('trips', 'Home'), workspace('web', 'Work')] };
  /** @param {string} [openedPane] */
  const draw = (openedPane) => sidebar.render(markHiddenGroups(layout, shown), openedPane === undefined ? undefined : { kind: 'pane', id: openedPane }, '', new Map());
  draw();
  const rows = () => [...element.querySelectorAll('.herdr-group, .herdr-workspace')].filter((row) => row instanceof window.HTMLElement);
  const names = () => rows().map((row) => (row.classList.contains('herdr-group') ? `[${row.textContent}]` : String(row.dataset.workspace)));
  /** Drags a row to the top of another — past the last one's end, none named — each 30px tall, one under another. @param {string} from @param {string} [to] */
  const drag = async (from, to) => {
    rows().forEach((row, at) => Object.defineProperty(row, 'getBoundingClientRect', { value: () => ({ top: 30 * at, height: 30, bottom: 30 * at + 30, left: 0, right: 200, width: 200 }), configurable: true }));
    const at = names().indexOf(from);
    const y = to === undefined ? 30 * rows().length + 5 : 30 * names().indexOf(to) + 2;
    /** @param {string} type @param {EventTarget | undefined} on @param {number} clientY */
    const pointer = (type, on, clientY) => on?.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: 50, clientY, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    pointer('pointerdown', rows()[at], 30 * at + 15);
    pointer('pointermove', window, (30 * at + 15 + y) / 2);
    pointer('pointermove', window, y);
    pointer('pointerup', window, y);
    await settled();
  };
  /** @param {string} selector @param {string} value @param {string} key */
  const type = async (selector, value, key) => {
    const box = element.querySelector(selector);
    assert.ok(box instanceof window.HTMLInputElement, selector);
    box.value = value;
    box.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await settled();
  };
  /** Presses a button of a group's head. @param {string} head @param {string} selector */
  const pressOn = (head, selector) => pressIn(rows()[names().indexOf(head)] ?? element, selector);
  return { element, changes, draw, names, drag, type, pressOn, shown: groupsShown.value };
}

/** What stands open of herdr's, wherever it is in the page. */
export const openOfHerdrs = () => [...window.document.querySelectorAll('.herdr-row-dressed, .herdr-group-name, .herdr-tab-name, .herdr-icon-palette')].filter((one) => one.closest('[hidden]') === null).length;
