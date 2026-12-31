// @ts-check
// The sidebar, to the left of the page: its head with the search and the options, and under it the list — herdr's workspaces
// with their tabs, or every session. What is chosen here goes into the page's state, for the page to be drawn from, and is kept
// by the browser: how the lists are ordered and narrowed, for all its windows at once.
import { leftOut } from '../model/folder-filter.js';
import { leftOutOfGroups, parseGroupsShown, withGroupRenamed } from '../model/group-filter.js';
import { parseEndings, parseMemory } from '../model/open-tabs.js';
import { askViewer } from './ask-viewer.js';
import { byId, h, isByTouch } from './dom.js';
import { createFolderFilter } from './folder-filter.js';
import { createGroupFilter } from './group-filter.js';
import { createHerdrSidebar } from './herdr-sidebar.js';
import { icon } from './icons.js';
import { createOpenTabs } from './open-tabs.js';
import { recall, remember } from './remembered.js';
import { createResizer, restoreWidth } from './resizer.js';
import { createSessionList } from './session-list.js';
import { createSidebarHead } from './sidebar-head.js';

/** @typedef {import('./page-state.js').Told} Told */

/** Where the browser keeps what is chosen for the lists: which one is shown, their order, the folder and the groups they are narrowed to. */
const keys = { list: 'viewer.sidebar', order: 'viewer.sessionOrder', folder: 'viewer.folderFilter', groups: 'viewer.groupFilter' };
/** @type {import('./resizer.js').PanelWidth} */
const sidebarWidth = { property: '--sidebar-width', storageKey: 'viewer.sidebarWidth' };
/** Whether the sidebar is put away: 'yes', or 'no'. */
const collapsedKey = 'viewer.sidebarCollapsed';
/** On a touch screen the first so many rows are drawn, more as the reader gets to the end of them: a thousand were most of a phone's page. */
const rowsOnTouch = 150;

/**
 * @param {object} parts
 * @param {HTMLElement} parts.layout — the page's: it has the width of the sidebar, and whether it is put away
 * @param {import('./page-state.js').PageState} parts.state
 * @param {Pick<import('./herdr-catch-up.js').HerdrCatchUp, 'carryOut' | 'toggleKept'>} parts.herdr
 * @param {import('./folder-offers.js').Folders} parts.folders
 * @param {Pick<import('./page-address.js').PageAddress, 'go' | 'willLead'>} parts.address — the page's
 * @param {HTMLElement} parts.pathButton — opens a file by its path: it stands among the buttons both lists have
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createSidebar({ layout, state, herdr, folders, address, pathButton }, overlays) {
  mountDivider(byId('sidebar', HTMLElement), layout);
  const list = byId('session-list', HTMLElement);
  const herdrPanel = byId('herdr-panel', HTMLElement);
  const search = byId('search', HTMLInputElement);

  // ---------- What is chosen

  /** @returns {Partial<Told>} */
  const kept = () => ({
    listChosen: recall(keys.list) === 'sessions' ? 'sessions' : 'herdr',
    sessionOrder: recall(keys.order) === 'activity' ? 'activity' : 'lamps',
    folder: recall(keys.folder) || undefined,
    groupsChosen: parseGroupsShown(recall(keys.groups)),
  });
  const following = optionBox('follow', { key: 'viewer.follow', yes: 'on', no: 'off' });
  const withSdk = optionBox('show-sdk', { key: 'viewer.sdk', yes: 'shown', no: 'hidden' });
  const byWorkspace = optionBox('group-workspaces', { key: 'viewer.workspaces', yes: 'grouped', no: 'flat' });
  const closedOnly = optionBox('closed-only', { key: 'viewer.closed', yes: 'only', no: 'all' });
  /** @returns {Partial<Told>} */
  const options = () => ({ isFollowing: following.checked, withSdk: withSdk.checked, byWorkspace: byWorkspace.checked, closedOnly: closedOnly.checked });
  const rowsAtOnce = isByTouch() ? rowsOnTouch : Number.POSITIVE_INFINITY;
  // a search the browser kept over a reload goes on
  state.change({ ...kept(), ...options(), search: search.value, rowsAtOnce });
  for (const option of [following, withSdk, byWorkspace, closedOnly]) option.addEventListener('change', () => state.change(options()));
  search.addEventListener('input', () => state.change({ search: search.value }));
  // chosen in another window of the browser
  window.addEventListener('storage', ({ key }) => {
    if (Object.values(keys).some((one) => one === key)) state.change(kept());
  });
  /** @param {Told['groupsChosen']} groupsChosen */
  const chooseGroups = (groupsChosen) => {
    remember(keys.groups, JSON.stringify(groupsChosen));
    state.change({ groupsChosen });
  };

  // ---------- The lists, and what stands over them

  const folderFilter = createFolderFilter({
    // what the list shown now is of: herdr's tabs, or every session
    paths: () => {
      const { mode, layout, sessions } = state.now();
      const folders = mode === 'herdr' ? layout.workspaces.flatMap((workspace) => workspace.tabs.map((tab) => tab.folder)) : sessions.map((session) => session.cwd);
      return folders.filter((folder) => folder !== undefined);
    },
    choose: (folder) => {
      remember(keys.folder, folder ?? '');
      state.change({ folder });
    },
  }, overlays);
  const groupFilter = createGroupFilter({ choose: chooseGroups });
  list.before(groupFilter.now, folderFilter.now);
  const herdrList = createHerdrSidebar(herdrPanel, {
    carryOut: herdr.carryOut,
    address,
    folders,
    toggleKept: herdr.toggleKept,
    lists: {
      chooseOrder: (sessionOrder) => {
        remember(keys.order, sessionOrder);
        state.change({ sessionOrder });
      },
      chooseGroups,
      renameGroup: (names) => chooseGroups(withGroupRenamed(state.now().groupsChosen, names)),
    },
  }, overlays);
  const sessionList = createSessionList(list, {
    more: () => state.change({ rowsAtMost: state.now().rowsAtMost + rowsAtOnce }),
  });
  const openTabs = createOpenTabs({
    readEndings: async () => parseEndings(await askViewer('/api/tabs/endings')),
    readMemory: async () => parseMemory(await askViewer('/api/tabs/memory')),
    now: () => Date.now(),
    rowOf: herdrList.rowOf,
    open: address.go,
  }, overlays);
  document.body.append(openTabs.element);
  const head = createSidebarHead({
    row: byId('brand', HTMLElement),
    searchRow: byId('search-row', HTMLElement),
    search,
    options: byId('session-options', HTMLElement),
    newWorkspace: herdrList.newButton,
    tools: [openTabs.button, folderFilter.button, pathButton, folderFilter.choices],
    onMode: (listChosen) => {
      remember(keys.list, listChosen);
      state.change({ listChosen });
    },
  }, overlays);

  // ---------- What each is drawn from

  // there is no list of herdr's before herdr is heard from
  state.watch(['mode', 'isHerdrThere'], ({ mode, isHerdrThere }) => {
    head.show({ mode, herdr: isHerdrThere });
    herdrPanel.hidden = mode !== 'herdr';
    list.hidden = mode === 'herdr';
    openTabs.button.hidden = !isHerdrThere;
  });
  state.watch(['mode', 'workspaces'], ({ mode, workspaces }) => {
    if (mode === 'herdr') search.placeholder = 'Search workspaces, sessions';
    else search.placeholder = workspaces.herdr ? 'Search by title, folder or workspace' : 'Search by title or folder';
    for (const option of ['group-workspaces-option', 'closed-only-option']) byId(option, HTMLElement).hidden = !workspaces.herdr;
  });
  state.watch(['folder', 'lit', 'seen'], ({ folder, lit, seen }) => folderFilter.show(folder, leftOut(lit, seen)));
  state.watch(['groups', 'lit', 'seen'], ({ groups, lit, seen }) => groupFilter.show(groups, leftOutOfGroups(lit, seen)));
  // how long ago each workspace was opened goes on with the minutes
  state.watch(['mode', 'lit', 'groups', 'opened', 'recentTabs', 'search', 'sessionOrder', 'seen', 'lastOpened', 'minute'], (now) => {
    if (now.mode === 'herdr') herdrList.show(now);
  });
  state.watch(['lit', 'seen', 'sessions', 'minute'], openTabs.show);
  // how long ago each was worked on goes on with the minutes
  state.watch(['listing', 'rowsAtOnce', 'shown', 'workspaces', 'history', 'names', 'layout', 'copies', 'minute'], sessionList.show);

  return {
    /** A tab drawn as in herdr's list, its robot going on from where the list's is. */
    rowOf: herdrList.rowOf,
  };
}

/**
 * One of the options of the list, a box to check, as the browser kept it.
 * @param {string} id
 * @param {{ key: string, yes: string, no: string }} as
 * @returns {HTMLInputElement}
 */
function optionBox(id, { key, yes, no }) {
  const box = byId(id, HTMLInputElement);
  box.checked = recall(key) === yes;
  box.addEventListener('change', () => void remember(key, box.checked ? yes : no));
  return box;
}

/**
 * The divider beside the sidebar: dragged, it makes the sidebar wider; pressed twice, it puts it away until a button at the edge
 * brings it back. The browser remembers both. On a narrow screen the sidebar is a drawer, whatever became of it here.
 * @param {HTMLElement} sidebar
 * @param {HTMLElement} layout
 */
function mountDivider(sidebar, layout) {
  restoreWidth(layout, sidebarWidth);
  layout.classList.toggle('sidebar-collapsed', recall(collapsedKey) === 'yes');
  /** The one pressed goes, and the other has the cursor in its place. @param {{ from: HTMLElement, to: HTMLElement, collapsed: boolean }} by */
  const change = ({ from, to, collapsed }) => {
    const isFocused = document.activeElement === from;
    layout.classList.toggle('sidebar-collapsed', collapsed);
    remember(collapsedKey, collapsed ? 'yes' : 'no');
    if (isFocused) to.focus();
  };
  const back = h('button', {
    className: 'sidebar-restore',
    title: 'Show session list',
    attrs: { type: 'button', 'aria-label': 'Show session list', 'aria-controls': sidebar.id },
  }, [icon('chevron')]);
  const divider = createResizer({
    layout,
    width: sidebarWidth,
    side: 'left',
    min: 200,
    max: () => Math.min(520, window.innerWidth * 0.45),
    measure: () => sidebar.getBoundingClientRect().width,
    label: 'Session list width',
    className: 'sidebar-resizer',
    collapse: () => change({ from: divider, to: back, collapsed: true }),
  });
  // like dragging the divider, a click beside the conversation leaves the cursor in the draft
  back.addEventListener('mousedown', (event) => event.preventDefault());
  back.addEventListener('click', () => change({ from: back, to: divider, collapsed: false }));
  sidebar.append(divider);
  sidebar.after(back);
}
