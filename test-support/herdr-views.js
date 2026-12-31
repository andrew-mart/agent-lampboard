// herdr's views under test, the sidebar and the tab bar, over a workspace made up for them, in a page of their own
// (around-view.js). What they ask for is recorded, and done unless a test says otherwise.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { noNames } from '../public/model/session-names.js';
import { pageAround } from './around-view.js';

export const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
export const { createHerdrSidebar, paneFacts } = await import('../public/view/herdr-sidebar.js');
export const { createTabBar } = await import('../public/view/tab-bar.js');
const { readReply } = await import('../public/model/herdr-commands.js');
const { markHiddenGroups } = await import('../public/model/group-filter.js');
const { withTabLampsOff } = await import('../public/model/lamps.js');
/** The page around the views: what is open over it, the presses and the Escapes of its user. */
export const page = pageAround(window);
// jsdom lays nothing out, so it has no scrolling; the tab bar scrolls the open tab into view
window.HTMLElement.prototype.scrollIntoView = () => undefined;
// so there is nothing at a point of the page either, unless a test tells what a drag comes over
window.document.elementFromPoint = () => null;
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

/** Lucide's icons a test picks from, with the words they are found by. */
const lucideWords = { star: ['favorite'], wallet: ['money', 'finance'], coins: ['finance'] };
globalThis.fetch = async (/** @type {string | URL | Request} */ address) => {
  if (String(address).endsWith('/lucide/tags.json')) return Response.json(lucideWords);
  throw new TypeError('Failed to fetch');
};

/** The reply to a command that herdr did not carry out. */
export const failed = { ok: false, error: 'failed' };

/**
 * @typedef {import('../public/model/herdr-commands.js').CommandName} CommandName
 * @typedef {[what: string, of: unknown]} Asked — a command of herdr's by its name, with its parts as the viewer gets them; or of
 *   the page: open, an address; keep, a pane's agent kept lit or let go out; remember, a folder opened in
 * @typedef {object} Told
 * @property {Partial<Record<CommandName, unknown>>} [replies] - herdr's to a command, or what gives one by its parts; any
 *   other is done, and what it opens is the pane w2:p9
 * @property {Partial<import('../public/view/folder-offers.js').Folders>} [folders] - none worked in, unless told
 * @property {Partial<import('../public/view/herdr-sidebar.js').ListsChosen>} [lists] - what follows a choice at a list's head:
 *   nothing, unless told
 */

/**
 * What the views are drawn from: nothing is opened, searched for, seen or chosen, unless told.
 * @param {import('../public/model/herdr.js').HerdrLayout} lit
 * @param {Partial<import('../public/view/herdr-sidebar.js').SidebarNow & import('../public/view/tab-bar.js').TabBarNow>} [told]
 * @returns {import('../public/view/herdr-sidebar.js').SidebarNow & import('../public/view/tab-bar.js').TabBarNow}
 */
export const drawnFrom = (lit, told) => ({ lit, groups: { kind: 'all' }, opened: undefined, recentTabs: [], search: '', sessionOrder: 'lamps', seen: new Map(), lastOpened: new Map(), names: noNames, ...told });

/**
 * What the views are given by the page, and all that they ask of it.
 * @param {Told} [told]
 */
export function partsOfViews({ replies = {}, folders = {}, lists = {} } = {}) {
  /** @type {Asked[]} */
  const asked = [];
  /** @param {string} target */
  const open = (target) => void asked.push(['open', target]);
  /** @type {import('../public/model/herdr-commands.js').CarryOut} */
  const carryOut = async (name, parts) => {
    const sent = JSON.parse(JSON.stringify(parts));
    asked.push([name, sent]);
    const reply = replies[name] ?? { ok: true, target: '#/pane/w2:p9', panes: [] };
    return readReply(name, typeof reply === 'function' ? await reply(sent) : reply);
  };
  return {
    asked,
    carryOut,
    nameAnew: async () => /** @type {const} */ ({ ok: true }),
    // whoever asks for something waits for it here, and goes on to nothing else
    address: { go: open, willLead: () => (/** @type {string} */ target) => (open(target), true) },
    /** @type {import('../public/view/folder-offers.js').Folders} */
    folders: {
      workedIn: () => [],
      there: async (known) => known,
      onDisk: async () => [],
      separator: () => '/',
      remember: (folder) => void asked.push(['remember', folder]),
      ...folders,
    },
    toggleKept: (/** @type {import('../public/model/herdr.js').HerdrPane} */ { id }) => void asked.push(['keep', id]),
    /** @type {import('../public/view/herdr-sidebar.js').ListsChosen} */
    lists: { chooseOrder: () => undefined, chooseGroups: () => undefined, renameGroup: () => undefined, ...lists },
  };
}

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
 * The tab bar above a session of web — s1, in the tab nobody named, unless told — and what it asks of the page.
 * @param {string} [session]
 * @param {import('../public/model/herdr.js').HerdrWorkspace} [workspace]
 * @param {Told & { corner?: HTMLElement, tabActions?: readonly import('../public/model/herdr.js').TabAction[] }} [told] - corner: what
 *   stands at the bar's end; tabActions: what herdr's plugins have for a tab, nothing unless told
 */
export function barAboveSession(session = 's1', workspace = web, { corner = document.createElement('div'), tabActions = [], ...told } = {}) {
  const { asked, ...parts } = partsOfViews(told);
  const bar = createTabBar({ ...parts, corner }, page.overlays);
  window.document.body.append(bar.element);
  bar.show(drawnFrom({ herdr: true, ...(tabActions.length === 0 ? {} : { tabActions }), workspaces: [workspace] }, { opened: { kind: 'session', id: session } }));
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

/** A sidebar in the page, over web, and what it asks of the page. @param {Told} [told] */
export function changingSidebar(told) {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  const { asked, ...parts } = partsOfViews(told);
  const sidebar = createHerdrSidebar(element, parts, page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  return { element, sidebar, asked };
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
  const clicked = element.querySelector(selector);
  assert.ok(clicked, `no ${selector}`);
  const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  clicked.dispatchEvent(click);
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

/**
 * Workspaces in groups — notes in none, api and web in Work, trips in Home — with what the sidebar asks of the page, and the
 * groups chosen to be shown.
 * @param {Told['replies']} [replies]
 */
export function groupedSidebar(replies = {}) {
  const element = window.document.createElement('div');
  window.document.body.replaceChildren(element);
  /** @type {import('../public/model/group-filter.js').GroupsShown} */
  let shown = { kind: 'all' };
  /** @type {Told['lists']} */
  const lists = {
    chooseGroups(next) {
      shown = next;
      draw();
    },
    renameGroup: (names) => void asked.push(['rename the group shown', names]),
  };
  const { asked, ...parts } = partsOfViews({ replies, lists });
  const sidebar = createHerdrSidebar(element, parts, page.overlays);
  /** @param {string} id @param {string} [group] */
  const workspace = (id, group) => ({ ...web, id, label: id, ...(group === undefined ? {} : { group }), tabs: [{ id: `${id}:t1`, number: 1, label: 'one', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: `${id}:p1` })] }] });
  const layout = { herdr: true, groups: ['Home', 'Work'], workspaces: [workspace('api', 'Work'), workspace('notes'), workspace('trips', 'Home'), workspace('web', 'Work')] };
  /** @param {string} [openedPane] */
  const draw = (openedPane) => sidebar.show(drawnFrom(markHiddenGroups(layout, shown), { groups: shown, opened: openedPane === undefined ? undefined : { kind: 'pane', id: openedPane } }));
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
  return { element, asked, draw, names, drag, type, pressOn, shown: () => shown };
}

/** What stands open of herdr's, wherever it is in the page. */
export const openOfHerdrs = () => [...window.document.querySelectorAll('.herdr-row-dressed, .herdr-group-name, .herdr-tab-name, .herdr-icon-palette')].filter((one) => one.closest('[hidden]') === null).length;
