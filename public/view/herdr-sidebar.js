// @ts-check
// herdr in the sidebar: its workspaces, in the groups their user made of them, and under them every session of every
// workspace with its agent's lamp. What is open there is named, closed, hidden and moved from its row.
import { withoutOutside } from '../model/folder-filter.js';
import { everyGroup, withGroupHidden } from '../model/group-filter.js';
import { onOneLine, paneTarget, placeOf, searchLayout, sessionsByActivity, tabTarget, workspaceName, workspacesShown } from '../model/herdr.js';
import { groupLamp, paneLamp } from '../model/lamps.js';
import { openedLastIn } from '../model/last-opened.js';
import { workspaceTab } from '../model/recent-tabs.js';
import { labelWithIcon } from '../model/tab-icon.js';
import { tabName, tabNaming } from '../model/tab-name.js';
import { groupDroppedBefore, groupedItems, workspaceDropped } from '../model/workspace-groups.js';
import { h, link } from './dom.js';
import { ontoOtherWorkspace } from './drag-onto-workspace.js';
import { allowDragging } from './drag-order.js';
import { lampOf, voiceLamp } from './herdr-lamps.js';
import { askName, idToggle, nameWorkspace, pickWorkspaceIcon } from './herdr-naming.js';
import { iconButton } from './icon-button.js';
import { createIconPicker, forWorkspace } from './icon-picker.js';
import { icon } from './icons.js';
import { createNewWorkspaceForm } from './new-workspace-form.js';
import { createRowButtons } from './row-buttons.js';
import { sessionRowParts } from './session-row.js';
import { showAge } from './tab-age.js';
import { createWorkClock } from './work-clock.js';
import { workspaceIconOf } from './workspace-icon.js';
import { tintByWorkspace } from './workspace-tint.js';

/**
 * @typedef {object} SidebarParts
 * @property {import('../model/herdr-commands.js').CarryOut} carryOut — resolves once the page shows the change
 * @property {Pick<import('./page-address.js').PageAddress, 'go' | 'willLead'>} address — the page's
 * @property {import('./folder-offers.js').Folders} folders
 * @property {(pane: import('../model/herdr.js').HerdrPane) => void} toggleKept — its agent's lamp is kept lit to come back to, or
 *   let go out
 * @property {ListsChosen} lists
 */

/**
 * How the lists are shown, chosen at their heads: they are drawn anew with it.
 * @typedef {object} ListsChosen
 * @property {(order: import('../model/herdr.js').SessionOrder) => void} chooseOrder — the sessions with their lamps lit first, or
 *   the latest change first
 * @property {(shown: import('../model/group-filter.js').GroupsShown) => void} chooseGroups — a group alone, or all but it
 * @property {(names: { from: string, to: string }) => void} renameGroup — a group shown alone, or hidden, goes by its new name
 */

/**
 * What the lists are drawn from (page-state.js); recentTabs: a workspace's row goes to the tab of it opened last.
 * @typedef {Pick<import('./page-state.js').PageNow, 'lit' | 'groups' | 'opened' | 'recentTabs' | 'search' | 'sessionOrder' | 'seen' | 'lastOpened'>} SidebarNow
 */

/**
 * All that shows in a session's row, or a terminal's, as the sessions list draws it (session-row.js): its workspace's icon,
 * its title — the terminal's, else its tab's name — where it runs under it, its workspace's colour, and its lamp on the
 * right, as the workspaces have it. The rows of the tab switcher and of the open tabs are drawn so too (rowOf).
 * @param {{ workspace: import('../model/herdr.js').HerdrWorkspace, tab: import('../model/herdr.js').HerdrTab, pane: import('../model/herdr.js').HerdrPane }} place
 * @param {import('../model/lamps.js').SeenPanes} seen — the answers seen, the lamps out
 */
export function paneFacts({ workspace, tab, pane }, seen) {
  const what = pane.agent === 'claude' ? undefined : pane.agent;
  const title = pane.title === '' ? undefined : pane.title;
  const named = tabName(workspace, tab);
  return {
    pane: pane.id,
    title: title === undefined ? named : title,
    where: [workspaceName(workspace), title === undefined ? undefined : named, what].filter((part) => part !== undefined).join(' · '),
    workspace: { label: workspace.label, icon: workspace.icon, number: workspace.number },
    voice: pane.voice,
    lamp: paneLamp(pane, seen),
  };
}
/** @typedef {ReturnType<typeof paneFacts>} PaneFacts */

/**
 * herdr's workspaces, and the sessions in them by their latest activity. "+" — newButton, for the page to put beside
 * the search — opens a new one: named, in a folder, with a terminal or Claude Code in it; the page goes to it. The
 * form shows at the top, above the workspaces, and stays put while herdr is looked at again; "+" again puts it away.
 * A click on the open workspace or the open session — a second click, the first opened it — shows its buttons, as an
 * open tab has them: one names it — for a session, its tab — the other closes it once the closing is confirmed.
 * @param {HTMLElement} element — the sidebar's place for it
 * @param {SidebarParts} parts
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createHerdrSidebar(element, { carryOut, address, folders, toggleKept, lists }, overlays) {
  /** How long each workspace and agent has been at work: their robots' story goes on across redrawing. */
  const clock = createWorkClock(() => Date.now());
  let shown = '';
  /** Which workspace and session are open, as the rows were marked last. */
  let picked = '';
  /** The rows drawn, with what each is of: the open ones are marked on them. */
  /** @type {{ row: HTMLElement, workspace: import('../model/herdr.js').HerdrWorkspace }[]} */
  let workspaceRows = [];
  /** @type {{ row: HTMLElement, pane: import('../model/herdr.js').HerdrPane }[]} */
  let sessionRows = [];
  /**
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @param {SidebarNow['recentTabs']} recentTabs
   * @returns {string | undefined} — none for one with no tab to open
   */
  const workspaceTarget = (workspace, recentTabs) => {
    const tab = workspaceTab(workspace, recentTabs);
    return tab === undefined ? undefined : tabTarget(tab);
  };
  /**
   * Marks the open workspace and session among the rows drawn, and leads each workspace's to its tab.
   * @param {ReturnType<typeof placeOf> | undefined} place
   * @param {Pick<SidebarNow, 'opened' | 'recentTabs'>} now
   */
  const markOpen = (place, { opened, recentTabs }) => {
    for (const { row, workspace } of workspaceRows) {
      row.classList.toggle('selected', workspace.id === place?.workspace.id);
      // a workspace goes to the tab of it opened last, which moves as the page does
      const target = workspaceTarget(workspace, recentTabs);
      if (target !== undefined) row.setAttribute('href', target);
    }
    for (const { row, pane } of sessionRows) row.classList.toggle('selected', opened !== undefined && (opened.kind === 'session' ? pane.session === opened.id : pane.id === opened.id));
  };
  /** Each workspace as pale as it was opened long ago; the open one tells nothing of that. @param {SidebarNow} now */
  const showAges = ({ lastOpened }) => {
    for (const { row, workspace } of workspaceRows) {
      if (row.classList.contains('selected')) row.title = '';
      else showAge(row, openedLastIn(workspace, lastOpened));
    }
  };
  /** What the sidebar was given last: drawn again once a name is typed or a closing answered. @type {SidebarNow | undefined} */
  let given;
  /** The icons put on tabs and workspaces last, as herdr's layout tells them. */
  const recentIcons = () => given?.lit.recentIcons ?? [];
  /** The tab the page shows, by its id. */
  const openTab = () => (given?.opened === undefined ? undefined : placeOf(given.lit, given.opened)?.tab.id);
  /** While a row is being named or closed the lists stay as they are: a look at herdr every few seconds would undo the
   * typing. */
  let busy = false;
  /** Whether the workspaces hidden from the list are shown at its end, from its button. */
  let hiddenOpen = false;
  /** Drawn as herdr was told last, but for what is as it was. */
  const drawAgain = () => {
    if (given !== undefined) sidebar.show(given);
  };
  /** The lists follow herdr again: drawn anew only for what changed meanwhile. */
  const goOn = () => {
    busy = false;
    drawAgain();
  };
  /** The lists drawn anew, what a row gave way to put back. */
  const redraw = () => {
    shown = '';
    goOn();
  };

  const rowButtons = createRowButtons({
    isHeld: () => busy,
    hold: () => {
      busy = true;
    },
    drawAnew: redraw,
    groups: () => given?.lit.groups ?? [],
    openTab,
  }, overlays);

  /**
   * The buttons at the end of a group's head: it shown alone, or the others with it again; it hidden — none while it is
   * the only one shown.
   * @param {import('../model/group-filter.js').GroupName} group
   * @param {SidebarNow['groups']} now
   */
  const groupButtons = (group, now) => {
    const alone = now.kind === 'only';
    const only = iconButton('herdr-group-only', 'filter', alone ? 'Show every group again' : 'Show only this group');
    only.setAttribute('aria-pressed', String(alone));
    only.addEventListener('click', () => {
      if (!busy) lists.chooseGroups(alone ? everyGroup : { kind: 'only', group });
    });
    const hide = iconButton('herdr-group-hide', 'hide', 'Hide this group from the lists, its workspaces open as they are');
    hide.addEventListener('click', () => {
      if (!busy) lists.chooseGroups(withGroupHidden(now, group));
    });
    return h('span', { className: 'herdr-group-buttons' }, alone ? [only] : [only, hide]);
  };

  /** @param {string} group @param {string} name */
  const renameGroup = async (group, name) => {
    const outcome = await carryOut('renameGroup', { group, name });
    if (outcome.ok) lists.renameGroup({ from: group, to: onOneLine(name) });
    return outcome;
  };

  /**
   * A group's head over its workspaces. Its name pressed turns into a box holding it — Enter names the group, Escape or a
   * click elsewhere leaves it; dragged, the head takes the group along.
   * @param {string} name
   * @param {SidebarNow['groups']} now
   */
  const groupHead = (name, now) => {
    const label = h('button', { className: 'herdr-group-label', text: name, title: 'Press to rename the group, drag to move it', attrs: { type: 'button' } });
    const head = h('div', { className: 'herdr-group', attrs: { 'data-group': name } }, [label, groupButtons(name, now)]);
    label.addEventListener('click', () => {
      if (busy) return;
      busy = true;
      const box = h('input', { className: 'herdr-group-name', attrs: { type: 'text', maxlength: '60', 'aria-label': 'Name of the group' } });
      box.value = name;
      const labelAnew = () => [...workspacesList.querySelectorAll('.herdr-group-label')].find((one) => one.textContent === name);
      askName(box, {
        within: overlays.open(box, { insteadOf: head, closesOn: 'click', onClose: redraw, openerAnew: labelAnew }),
        send: () => (box.value.trim() === '' || box.value === name ? undefined : renameGroup(name, box.value)),
        refused: 'The group stayed as it was.',
      });
    });
    return head;
  };
  /** The head of the workspaces in no group: nothing to rename or move. @param {SidebarNow['groups']} now */
  const restHead = (now) => h('div', { className: 'herdr-group rest' }, [h('span', { className: 'herdr-group-label', text: 'No group' }), groupButtons(undefined, now)]);

  /**
   * A click on the open workspace's icon — a second click, the first opened it, as for its buttons — opens the icons to pick
   * from under it. The lists stay as they are meanwhile. A click on the icon of a row not open opens the row.
   * @param {HTMLElement} row
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   */
  const offerIcon = (row, workspace) => {
    const shown = row.querySelector(':scope > .workspace-icon');
    if (!(shown instanceof window.HTMLElement)) return;
    shown.addEventListener('click', (event) => {
      if (!row.classList.contains('selected')) return;
      event.preventDefault();
      event.stopPropagation();
      if (busy) return;
      busy = true;
      pickWorkspaceIcon(shown, workspace, { carryOut, recentIcons: recentIcons(), of: openTab(), onDone: redraw, onAway: goOn }, overlays);
    });
  };
  /**
   * Its icon is picked beside its name.
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @returns {import('./row-buttons.js').RowSubject['naming']}
   */
  const workspaceNaming = (workspace) => (box) => {
    box.value = workspaceName(workspace);
    const picker = createIconPicker(workspace.icon, box, forWorkspace(recentIcons()), overlays);
    return { beside: [picker.element], send: () => (box.value.trim() === '' ? undefined : nameWorkspace(carryOut, workspace, box.value, picker.picked())) };
  };
  /**
   * Its icon stands in the box, an emoji ahead of its name.
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @param {import('../model/herdr.js').HerdrTab} tab
   * @returns {import('./row-buttons.js').RowSubject['naming']}
   */
  const tabNamingInRow = (workspace, tab) => (box) => {
    const naming = tabNaming(workspace, tab);
    box.value = labelWithIcon(naming.now.icon, naming.now.words);
    const id = idToggle(naming, 'herdr-row-id-prefix');
    const send = () => {
      const label = naming.labelFor({ icon: undefined, hasId: id.isOn(), words: box.value });
      return label === undefined ? undefined : carryOut('renameTab', { tab: tab.id, label });
    };
    return { beside: id.elements, send };
  };
  const slot = h('div', { className: 'herdr-workspace-slot', attrs: { hidden: '' } });
  const workspacesList = h('div', { className: 'herdr-workspaces', attrs: { role: 'list' } });
  const head = h('div', { className: 'herdr-tabs-head' });
  const tabsList = h('div', { className: 'herdr-tabs', attrs: { role: 'list' } });
  element.replaceChildren(slot, workspacesList, head, tabsList);
  /** The rows of the workspaces' list as drawn last — groups' names among them — and every workspace herdr has, by id. */
  /** @type {{ items: readonly import('../model/workspace-groups.js').ListItem[], all: readonly string[], groups: readonly string[] }} */
  let workspacesDrawn = { items: [], all: [], groups: [] };
  /**
   * A row of the list let go at another place: a workspace goes into the group there, and in herdr beside its neighbour; a
   * group's name takes the group.
   * @param {import('../model/workspace-groups.js').ListItem | undefined} item
   * @param {number} place — between the rows as they stood
   */
  const dropRow = async (item, place) => {
    const { items, all, groups } = workspacesDrawn;
    if (item?.kind === 'group' && item.name !== undefined) await carryOut('moveGroup', { group: item.name, before: groupDroppedBefore(items, item.name, place, groups) ?? null });
    if (item?.kind === 'workspace') {
      const { id, group } = item.workspace;
      const to = workspaceDropped(items, place, all);
      const from = all.indexOf(id);
      if (to.place !== from && to.place !== from + 1) await carryOut('moveWorkspace', { workspace: id, place: to.place });
      if (to.group !== group) await carryOut('groupWorkspace', { workspace: id, group: to.group ?? null });
    }
    redraw();
  };
  const listRows = () => [...workspacesList.querySelectorAll('.herdr-group, .herdr-workspace:not(.herdr-workspace-hidden)')].filter((row) => row instanceof window.HTMLElement);
  // a workspace's row dragged to another place among them moves it in herdr, on every device so, and into the group there;
  // the hidden ones, shown at the list's end, stay where they are. A row goes by its place: a group may be named as anything
  allowDragging(workspacesList, {
    items: listRows,
    axis: 'y',
    grip: undefined,
    scroller: element,
    idOf: (row) => (row.dataset.workspace === undefined && row.dataset.group === undefined ? undefined : String(listRows().indexOf(row))),
    canStart: () => !busy,
    onStart: () => {
      busy = true;
    },
    onDrop: (row, place) => void dropRow(workspacesDrawn.items[Number(row)], place),
    onCancel: redraw,
  });
  // a session's row dragged onto another workspace's row takes its tab there; the sessions keep their order
  allowDragging(tabsList, {
    items: () => [...tabsList.querySelectorAll('.herdr-tab')].filter((row) => row instanceof window.HTMLElement),
    axis: 'y',
    grip: undefined,
    scroller: element,
    idOf: (row) => row.dataset.tab,
    canStart: () => !busy,
    onStart: () => {
      busy = true;
    },
    onDrop: redraw,
    onCancel: redraw,
    order: 'fixed',
    onto: ontoOtherWorkspace({ carryOut, open: address.go, given: () => given, done: redraw }),
  });
  const newButton = h('button', { className: 'icon-button herdr-workspace-new', title: 'New herdr workspace', attrs: { type: 'button', 'aria-label': 'New workspace', 'aria-expanded': 'false' } }, [icon('plus')]);
  const startForm = () => {
    const within = overlays.open(slot, { opener: newButton, closesOn: 'escape', onClose: () => slot.replaceChildren() });
    const form = createNewWorkspaceForm({ within, installed: given?.lit ?? {}, carryOut, folders, willLead: address.willLead });
    slot.replaceChildren(form.element);
    form.focus();
  };
  newButton.addEventListener('click', () => (slot.hidden ? startForm() : overlays.close(slot)));

  /**
   * The button that shows the sessions hidden again, beside the list's name — none while none is hidden.
   * @param {number} hidden
   * @returns {HTMLButtonElement[]}
   */
  const hiddenShown = (hidden) => {
    if (hidden === 0) return [];
    const button = h('button', { className: 'herdr-hidden-show', text: `${hidden} hidden`, title: 'Show the hidden sessions again', attrs: { type: 'button' } });
    button.addEventListener('click', () => {
      button.disabled = true;
      void carryOut('showHiddenPanes', {}).then((outcome) => {
        if (!outcome.ok) button.disabled = false;
      });
    });
    return [button];
  };
  /**
   * The end of the workspaces' list: how many are hidden from it — none while none is — and, once its button is pressed,
   * those workspaces under it, dimmed; pressed again, it puts them away.
   * @param {readonly import('../model/herdr.js').HerdrWorkspace[]} hidden
   * @param {(workspace: import('../model/herdr.js').HerdrWorkspace) => HTMLElement} rowOf
   * @returns {HTMLElement[]}
   */
  const hiddenAtEnd = (hidden, rowOf) => {
    if (hidden.length === 0) return [];
    const title = hiddenOpen ? 'Put the hidden workspaces away' : 'Show the workspaces hidden from the list';
    const button = h('button', { className: 'herdr-workspaces-hidden', text: `${hidden.length} hidden`, title, attrs: { type: 'button', 'aria-expanded': String(hiddenOpen) } });
    button.addEventListener('click', () => {
      hiddenOpen = !hiddenOpen;
      shown = '';
      drawAgain();
    });
    const rows = hiddenOpen ? hidden.map(rowOf) : [];
    for (const row of rows) row.classList.add('herdr-workspace-hidden');
    return [button, ...rows];
  };
  /** The button that names the order the sessions are listed in; a press goes to the other. @param {SidebarNow['sessionOrder']} now */
  const orderButton = (now) => {
    const titles = {
      lamps: 'The sessions with their lamp lit first — at work, waiting, done, kept — then the idle; press for the latest change first',
      activity: 'The latest change first, lamps or not; press for the sessions with their lamp lit first',
    };
    const button = h('button', { className: 'herdr-order', text: now === 'lamps' ? 'Lamps first' : 'Latest first', title: titles[now], attrs: { type: 'button' } });
    button.addEventListener('click', () => lists.chooseOrder(now === 'lamps' ? 'activity' : 'lamps'));
    return button;
  };
  /** @param {PaneFacts} facts */
  const paneRowParts = ({ pane, title, where, workspace, voice, lamp }) =>
    sessionRowParts({ icon: workspace.icon, title, where }, [...voiceLamp([{ voice }]), lampOf(clock, pane, workspace.number, lamp)]);

  /** @param {import('../model/herdr.js').HerdrWorkspace} workspace @param {SidebarNow} now */
  const workspaceRow = (workspace, { recentTabs, seen }) => {
    const panes = workspace.tabs.flatMap((tab) => tab.panes);
    const row = link(workspaceTarget(workspace, recentTabs), 'herdr-workspace', [
      h('span', { className: 'herdr-number', text: String(workspace.number) }),
      ...workspaceIconOf(workspace.icon),
      h('span', { className: 'herdr-name', text: workspaceName(workspace) }),
      ...voiceLamp(panes),
      lampOf(clock, workspace.id, workspace.number, groupLamp(workspace.status, panes, seen)),
    ]);
    row.dataset.workspace = workspace.id;
    tintByWorkspace(row, workspace.label);
    rowButtons.offer(row, '.herdr-name', {
      names: 'Name this workspace',
      closes: 'Close the workspace: what runs in its tabs stops',
      naming: workspaceNaming(workspace),
      close: () => carryOut('closeWorkspace', { workspace: workspace.id }),
      hiding:
        workspace.hidden === true
          ? { isHidden: true, title: 'Show this workspace in the list again', change: () => carryOut('showWorkspace', { workspace: workspace.id }) }
          : { isHidden: false, title: 'Hide this workspace from the list, open as it is: it comes back while an agent of it waits for you', change: () => carryOut('hideWorkspace', { workspace: workspace.id }) },
      grouping: { now: workspace.group, put: (group) => carryOut('groupWorkspace', { workspace: workspace.id, group: group ?? null }) },
    });
    offerIcon(row, workspace);
    return row;
  };

  /** @param {Parameters<typeof paneFacts>[0]} found @param {SidebarNow} now */
  const sessionRow = ({ workspace, tab, pane }, { seen }) => {
    const row = link(paneTarget(pane), 'herdr-tab', paneRowParts(paneFacts({ workspace, tab, pane }, seen)));
    row.dataset.tab = tab.id;
    tintByWorkspace(row, workspace.label);
    // a lamp out may be one turned off, its agent at work: only an agent at rest is hidden
    const isAtRest = paneLamp(pane, seen) === 'idle' && (pane.status === 'idle' || pane.status === 'done');
    rowButtons.offer(row, '.herdr-tab-text', {
      names: 'Name its tab',
      closes: 'Close its tab: what runs in it stops',
      naming: tabNamingInRow(workspace, tab),
      close: () => carryOut('closeTab', { tab: tab.id }),
      ...(isAtRest ? { hiding: { isHidden: false, title: 'Hide until its agent changes state', change: () => carryOut('hidePane', { pane: pane.id }) } } : {}),
      ...(pane.lamps === 'off' ? {} : { keep: { isLit: pane.kept === true, toggle: () => toggleKept(pane) } }),
    });
    return row;
  };

  /**
   * The workspaces by their groups. Those hidden are left out — one whose agent waits is in its place — and counted at the
   * list's end, whose press shows them under it.
   * @param {readonly import('../model/herdr.js').HerdrWorkspace[]} workspaces — those the lists are narrowed to
   * @param {SidebarNow} now
   */
  const drawWorkspaces = (workspaces, now) => {
    const { listed, hidden } = workspacesShown(workspaces, now.seen);
    const groups = now.lit.groups ?? [];
    const items = groupedItems(listed, groups, now.groups.kind === 'all' ? 'among-groups' : 'always');
    workspacesDrawn = { items, all: now.lit.workspaces.map((workspace) => workspace.id), groups };
    workspaceRows = [];
    /** @param {import('../model/herdr.js').HerdrWorkspace} workspace */
    const rowOf = (workspace) => {
      const row = workspaceRow(workspace, now);
      workspaceRows.push({ row, workspace });
      return row;
    };
    /** @param {import('../model/workspace-groups.js').ListItem} item */
    const rowOfItem = (item) => {
      if (item.kind === 'workspace') return rowOf(item.workspace);
      return item.name === undefined ? restHead(now.groups) : groupHead(item.name, now.groups);
    };
    workspacesList.replaceChildren(...items.map(rowOfItem), ...hiddenAtEnd(hidden, rowOf));
  };

  /**
   * The sessions of every workspace. Those their user hid while idle are left out until their agents change state.
   * @param {ReturnType<typeof sessionsByActivity>} sessions — those the lists are narrowed to
   * @param {SidebarNow} now
   */
  const drawSessions = (sessions, now) => {
    const listed = sessions.filter(({ pane }) => pane.hidden !== true);
    sessionRows = listed.map((found) => ({ row: sessionRow(found, now), pane: found.pane }));
    head.replaceChildren(`Sessions · ${listed.length}`, orderButton(now.sessionOrder), ...hiddenShown(sessions.length - listed.length));
    tabsList.replaceChildren(...sessionRows.map(({ row }) => row));
  };

  const sidebar = {
    newButton,
    /**
     * A session's row — or a terminal's — as the list draws it, for the tab switcher and the open tabs: its robots go on with
     * their story from where the list's are, rather than starting it anew.
     * @param {PaneFacts} facts
     * @returns {HTMLElement}
     */
    rowOf(facts) {
      const row = h('span', { className: 'herdr-tab' }, paneRowParts(facts));
      tintByWorkspace(row, facts.workspace.label);
      return row;
    },
    /** Drawn anew only for what is another. @param {SidebarNow} now */
    show(now) {
      given = now;
      if (busy) return;
      const { lit, groups, opened, recentTabs, search, sessionOrder, seen } = now;
      // the lists leave out the groups hidden and, narrowed to a folder, what is open outside it
      const workspaces = searchLayout(withoutOutside(lit.workspaces), search);
      const sessions = sessionsByActivity(lit.workspaces, search, seen, sessionOrder);
      const place = opened === undefined ? undefined : placeOf(lit, opened);
      const look = JSON.stringify([workspaces, lit.groups, groups, sessionOrder, sessions.map(({ pane }) => pane.id), [...seen], hiddenOpen]);
      const pick = JSON.stringify([place?.workspace.id, opened, recentTabs]);
      if (look === shown && pick === picked) return showAges(now);
      // the buttons are the open row's as it was drawn: they go as herdr has news, or another row is the open one, and the
      // lists are drawn anew as they close
      if (rowButtons.putAway()) return;
      // with nothing new in them the rows stay, and only which one is open moves: made anew, a long list and its robots cost a
      // phone a moment
      if (look !== shown) {
        drawWorkspaces(workspaces, now);
        drawSessions(sessions, now);
      }
      markOpen(place, now);
      showAges(now);
      shown = look;
      picked = pick;
    },
  };
  return sidebar;
}
