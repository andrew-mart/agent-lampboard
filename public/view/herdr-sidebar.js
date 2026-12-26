// @ts-check
// herdr in the sidebar: its workspaces, in the groups their user made of them, and under them every session of every
// workspace with its agent's lamp. What is open there is named, closed, hidden and moved from its row.
import { withoutOutside } from '../model/folder-filter.js';
import { workspaceNameOf } from '../model/folders.js';
import { everyGroup, withGroupHidden } from '../model/group-filter.js';
import { idPrefixOf, placeOf, searchLayout, sessionsByActivity, splitIdPrefix, tabName, tabTarget, withIdPrefix, workspaceName, workspacesShown } from '../model/herdr.js';
import { groupLamp, paneLamp } from '../model/lamps.js';
import { iconsAtHand } from '../model/recent-icons.js';
import { workspaceTab } from '../model/recent-tabs.js';
import { labelWithIcon, splitTabIcon, workspaceIcons } from '../model/tab-icon.js';
import { groupDroppedBefore, groupedItems, workspaceDropped } from '../model/workspace-groups.js';
import { h, link } from './dom.js';
import { ontoOtherWorkspace } from './drag-onto-workspace.js';
import { allowDragging } from './drag-order.js';
import { folderExample, offerFolders } from './folder-offers.js';
import { lampOf, voiceLamp } from './herdr-lamps.js';
import { askName, givenName, idPrefixToggle, renameWith, withIcon } from './herdr-naming.js';
import { drawnButton, iconButton } from './icon-button.js';
import { createIconPicker, openIconPalette } from './icon-picker.js';
import { icon } from './icons.js';
import { sessionRowParts } from './session-row.js';
import { startMark } from './start-buttons.js';
import { createWorkClock } from './work-clock.js';
import { workspaceIconOf } from './workspace-icon.js';
import { tintByWorkspace } from './workspace-tint.js';

/**
 * @typedef {import('../model/herdr-commands.js').Done} TabChange
 * @typedef {{ createWorkspace: (label: string, folder: string, start: import('../model/herdr-commands.js').TabStart, missing: 'refuse' | 'create') => Promise<import('../model/herdr-commands.js').NewWorkspace>, open: (target: string) => void, folders: () => readonly string[], foldersThere: (folders: readonly string[]) => Promise<readonly string[] | undefined>, foldersOnDisk: (typed: string) => Promise<readonly string[]>, separator: () => import('../model/folders.js').PathSeparator, renameWorkspace: (workspaceId: string, label: string) => Promise<TabChange>, closeWorkspace: (workspaceId: string) => Promise<TabChange>, hideWorkspace: (workspaceId: string) => Promise<TabChange>, showWorkspace: (workspaceId: string) => Promise<TabChange>, setWorkspaceIcon: (workspaceId: string, icon: string | undefined) => Promise<TabChange>, iconTags: () => Promise<Readonly<Record<string, readonly string[]>>>, renameTab: (tabId: string, label: string) => Promise<TabChange>, closeTab: (tabId: string) => Promise<TabChange>, hidePane: (paneId: string) => Promise<TabChange>, showHidden: () => Promise<TabChange>, keptLit: (pane: import('../model/herdr.js').HerdrPane) => boolean, keepLit: (pane: import('../model/herdr.js').HerdrPane) => void, sessionOrder: { value: () => import('../model/herdr.js').SessionOrder, choose: (order: import('../model/herdr.js').SessionOrder) => void }, groupsShown: { value: () => import('../model/group-filter.js').GroupsShown, choose: (shown: import('../model/group-filter.js').GroupsShown) => void }, recentIcons: () => readonly string[], recentTabs: () => readonly import('../model/herdr.js').Opened[], moveToWorkspace: (tabId: string, workspaceId: string) => Promise<TabChange>, moveWorkspace: (workspaceId: string, place: number) => Promise<TabChange>, groupWorkspace: (workspaceId: string, group: string | undefined) => Promise<TabChange>, renameGroup: (name: string, to: string) => Promise<TabChange>, moveGroup: (name: string, before: string | undefined) => Promise<TabChange>, elementAt: (x: number, y: number) => Element | undefined }} SidebarActions
 *   — createWorkspace, and the renames and closings, resolve once the page shows the change; open goes to a page address;
 *   folders: the folders to offer for a new workspace — typed before, where sessions ran; foldersThere: which of them
 *   are folders on the viewer's computer, as asked — none: it could not tell; foldersOnDisk: those on the
 *   viewer's computer for what is typed, offered after them; separator: how that computer parts a path; keptLit: whether an agent is
 *   kept lit to come back to now; keepLit: it marked so, or its mark taken off (model/lamps.js); sessionOrder: how the
 *   sessions are listed, chosen at the head of their list — their lamps lit first, or the latest change first;
 *   groupsShown: which groups of workspaces are listed, chosen at a group's head — it alone, or all but it; the choice
 *   draws the lists anew;
 *   recentTabs: what the page opened, the latest first — a workspace's row goes to the tab of it opened last;
 *   moveToWorkspace: a session's tab dragged onto another workspace's row goes there, resolved once the page shows it;
 *   moveWorkspace: a workspace dragged to a place between them as herdr has them, 0 before the first, resolved so too;
 *   groupWorkspace: a workspace put in a group of the list by its name, made if it is not there, or in none; renameGroup;
 *   moveGroup: a group put before another one, or after them all;
 *   elementAt: what the page shows at a point — where the drag is
 * @typedef {{ label: string, icon: import('./herdr-naming.js').RowIcon | undefined, idPrefix: string | undefined, rename: (label: string) => Promise<TabChange>, close: () => Promise<TabChange>, hiding: { way: 'hide' | 'show', change: () => Promise<TabChange>, title: string } | undefined, keep: { lit: () => boolean, toggle: () => void } | undefined, grouping: { now: string | undefined, put: (group: string | undefined) => Promise<TabChange> } | undefined, names: string, closes: string }} RowSubject
 *   — what a row stands for, to name and close: its name now, its icon — none: no icon to pick — how to change it;
 *   hiding: it hidden from the list, or one hidden shown there again — none: it is not hidden from there; keep: its
 *   agent kept lit to come back to — lit: whether it is now — none: a row of no one agent; grouping: the group it is in
 *   now, and how it is put in another — none: it is in no groups, a session; the buttons' titles
 */

/**
 * A session's row — or a terminal's — as the sessions list draws it (session-row.js): its workspace's icon, its title —
 * the terminal's, else its tab's name — where it runs under it, and its lamp on the right, as the workspaces have it. The
 * tab switcher's rows are drawn so too (rowOf).
 * @param {{ workspace: import('../model/herdr.js').HerdrWorkspace, tab: import('../model/herdr.js').HerdrTab, pane: import('../model/herdr.js').HerdrPane }} where
 * @param {HTMLElement} lamp
 * @returns {Node[]}
 */
function paneRowParts({ workspace, tab, pane }, lamp) {
  const what = pane.agent === 'claude' ? undefined : pane.agent;
  const title = pane.title === '' ? undefined : pane.title;
  const named = tabName(workspace, tab);
  const where = [workspaceName(workspace), title === undefined ? undefined : named, what].filter((part) => part !== undefined).join(' · ');
  return sessionRowParts({ icon: workspace.icon, title: title === undefined ? named : title, where }, [...voiceLamp([pane]), lamp]);
}

/** Why a workspace was not opened. */
/** @type {Readonly<Record<'empty' | 'no-folder' | 'not-created' | 'failed', string>>} */
const newWorkspaceRefusals = {
  empty: 'Name the workspace.',
  'no-folder': 'There is no such folder.',
  'not-created': 'The folder could not be made.',
  failed: 'herdr did not open the workspace.',
};

/**
 * herdr's workspaces, and the sessions in them by their latest activity. "+" — newButton, for the page to put beside
 * the search — opens a new one: named, in a folder, with a terminal or Claude Code in it; the page goes to it. The
 * form shows at the top, above the workspaces, and stays put while herdr is looked at again; "+" again puts it away.
 * A click on the open workspace or the open session — a second click, the first opened it — shows its buttons, as an
 * open tab has them: one names it — for a session, its tab — the other closes it once the closing is confirmed.
 * @param {HTMLElement} element — the sidebar's place for it
 * @param {SidebarActions} actions
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createHerdrSidebar(element, { createWorkspace, open, folders, foldersThere, foldersOnDisk, separator, renameWorkspace, closeWorkspace, hideWorkspace, showWorkspace, setWorkspaceIcon, iconTags, renameTab, closeTab, hidePane, showHidden, keptLit, keepLit, sessionOrder, groupsShown, recentIcons, recentTabs, moveToWorkspace, moveWorkspace, groupWorkspace, renameGroup, moveGroup, elementAt }, overlays) {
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
  /** @param {import('../model/herdr.js').HerdrWorkspace} workspace @returns {string | undefined} — none for one with no tab to open */
  const workspaceTarget = (workspace) => {
    const tab = workspaceTab(workspace, recentTabs());
    return tab === undefined ? undefined : tabTarget(tab);
  };
  /**
   * Marks the open workspace and session among the rows drawn, and leads each workspace's to its tab.
   * @param {ReturnType<typeof placeOf> | undefined} place
   * @param {import('../model/herdr.js').Opened | undefined} opened
   */
  const markOpen = (place, opened) => {
    for (const { row, workspace } of workspaceRows) {
      row.classList.toggle('selected', workspace.id === place?.workspace.id);
      // a workspace goes to the tab of it opened last, which moves as the page does
      const target = workspaceTarget(workspace);
      if (target !== undefined) row.setAttribute('href', target);
    }
    for (const { row, pane } of sessionRows) row.classList.toggle('selected', opened !== undefined && (opened.kind === 'session' ? pane.session === opened.id : pane.id === opened.id));
  };
  /** What the sidebar was given last: drawn again once a name is typed or a closing answered. */
  /** @type {{ layout: import('../model/herdr.js').HerdrLayout, opened: import('../model/herdr.js').Opened | undefined, search: string, seen: import('../model/lamps.js').SeenPanes } | undefined} */
  let given;
  /** While a row is being named or closed the lists stay as they are: a look at herdr every few seconds would undo the
   * typing. */
  let busy = false;
  /** What stands in the place of the open row while its buttons are shown. */
  /** @type {HTMLElement | undefined} */
  let openRow;
  /** Whether the workspaces hidden from the list are shown at its end, from its button. */
  let hiddenOpen = false;
  /** The lists follow herdr again: drawn anew only for what changed meanwhile. */
  const goOn = () => {
    busy = false;
    if (given !== undefined) sidebar.render(given.layout, given.opened, given.search, given.seen);
  };
  /** The lists drawn anew, what a row gave way to put back. */
  const redraw = () => {
    shown = '';
    goOn();
  };

  /**
   * The row's name — its text part — turns into a box holding it; Enter names it, a click elsewhere leaves it.
   * @param {HTMLElement} dressed
   * @param {Element} text
   * @param {RowSubject} subject
   */
  const startNaming = (dressed, text, subject) => {
    busy = true;
    const box = h('input', { className: 'herdr-row-name', attrs: { type: 'text', maxlength: '60', 'aria-label': subject.names } });
    // the icon picked beside the name: an emoji ahead of it, one of Lucide's kept by the viewer
    const rowIcon = subject.icon;
    const named = rowIcon === undefined ? { icon: undefined, name: subject.label } : splitTabIcon(subject.label);
    box.value = named.name;
    // a tab's session's id ahead of its name or not — its icon, in the box as it was, ahead of both
    const prefix = subject.idPrefix;
    const iconed = splitTabIcon(subject.label);
    const split = prefix === undefined ? undefined : splitIdPrefix(iconed.name, prefix);
    if (split !== undefined) box.value = labelWithIcon(iconed.icon, split.name);
    const idToggle = prefix === undefined || split === undefined ? undefined : idPrefixToggle({ prefix, pressed: split.prefixed, className: 'herdr-row-id-prefix' });
    const picker = rowIcon === undefined ? undefined : createIconPicker(rowIcon.current, box, { icons: rowIcon.atHand, title: 'Icon of the workspace', lucide: { tags: rowIcon.tags } }, overlays);
    /** @returns {import('./herdr-naming.js').Naming} — the name typed, with the icon picked — or the one it had while none is */
    const typed = () => {
      if (prefix !== undefined && idToggle !== undefined) {
        const typedName = splitTabIcon(box.value);
        return { label: labelWithIcon(typedName.icon, idToggle.on() ? withIdPrefix(prefix, typedName.name) : typedName.name), keeps: false, icon: undefined };
      }
      if (picker === undefined) return { label: box.value, keeps: false, icon: undefined };
      return picker.picked() ? withIcon(box.value, picker.icon()) : { label: labelWithIcon(named.icon, box.value), keeps: false, icon: undefined };
    };
    const before = typed().label;
    text.replaceWith(...(picker === undefined ? [] : [picker.element]), ...(idToggle === undefined ? [] : [idToggle.element]), box);
    dressed.querySelector('.herdr-row-actions')?.remove();
    overlays.open(dressed, { closesOn: 'click' });
    askName(box, {
      within: dressed,
      send: () => {
        const naming = typed();
        // a tab's name may be its session's id alone; a workspace's is no icon alone
        const isEmpty = (prefix === undefined ? box.value.trim() : naming.label) === '';
        return isEmpty || (naming.label === before && !naming.keeps) ? undefined : renameWith(subject, naming);
      },
      refused: 'herdr did not rename it.',
    }, overlays);
  };

  /**
   * The row's buttons give way to the question whether to close what it stands for: ✓ closes — the title tells what
   * that stops — ✕ keeps it.
   * @param {HTMLElement} dressed
   * @param {HTMLElement} actions
   * @param {RowSubject} subject
   */
  const startClosing = (dressed, actions, subject) => {
    busy = true;
    const yes = iconButton('herdr-row-confirm-close', 'check', subject.closes);
    const no = iconButton('herdr-row-confirm-cancel', 'cross', 'Keep it');
    const failed = h('span', { className: 'herdr-row-failed', attrs: { hidden: '' } });
    no.addEventListener('click', () => overlays.close(dressed));
    yes.addEventListener('click', () => {
      yes.disabled = true;
      void subject.close().then((outcome) => {
        if (outcome.ok) return overlays.close(dressed);
        yes.disabled = false;
        failed.hidden = false;
        failed.textContent = 'herdr did not close it.';
      });
    });
    actions.replaceChildren(yes, no, failed);
    yes.focus();
  };

  /**
   * The groups to put a workspace in, under its row: those there are, the one it is in marked, a new one to name, or none.
   * @param {HTMLElement} dressed
   * @param {NonNullable<RowSubject['grouping']>} grouping
   */
  const startGrouping = (dressed, { now, put }) => {
    busy = true;
    const failed = h('div', { className: 'herdr-row-failed', text: 'The group stayed as it was.', attrs: { hidden: '' } });
    /** @param {string | undefined} group */
    const choose = (group) => {
      failed.hidden = true;
      void put(group).then((outcome) => {
        if (outcome.ok) overlays.close(pick);
        else failed.hidden = false;
      });
    };
    /** @param {string} text @param {string | undefined} group */
    const choice = (text, group) => {
      const button = h('button', { className: 'herdr-group-choice', text, attrs: { type: 'button', 'aria-pressed': String(group !== undefined && group === now) } });
      button.addEventListener('click', () => choose(group));
      return button;
    };
    const box = h('input', { className: 'herdr-group-new', attrs: { type: 'text', maxlength: '60', placeholder: 'New group', 'aria-label': 'Name of a new group' } });
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && box.value.trim() !== '') choose(box.value);
    });
    const pick = h('div', { className: 'herdr-group-pick' }, [...(given?.layout.groups ?? []).map((name) => choice(name, name)), ...(now === undefined ? [] : [choice('No group', undefined)]), box, failed]);
    dressed.after(pick);
    overlays.open(pick, { onClose: redraw });
    box.focus();
  };

  /**
   * The buttons at the end of a group's head: it shown alone, or the others with it again; it hidden — none while it is
   * the only one shown.
   * @param {import('../model/group-filter.js').GroupName} group
   */
  const groupButtons = (group) => {
    const now = groupsShown.value();
    const alone = now.kind === 'only';
    const only = iconButton('herdr-group-only', 'filter', alone ? 'Show every group again' : 'Show only this group');
    only.setAttribute('aria-pressed', String(alone));
    only.addEventListener('click', () => {
      if (!busy) groupsShown.choose(alone ? everyGroup : { kind: 'only', group });
    });
    const hide = iconButton('herdr-group-hide', 'hide', 'Hide this group from the lists, its workspaces open as they are');
    hide.addEventListener('click', () => {
      if (!busy) groupsShown.choose(withGroupHidden(now, group));
    });
    return h('span', { className: 'herdr-group-buttons' }, alone ? [only] : [only, hide]);
  };

  /**
   * A group's head over its workspaces. Its name pressed turns into a box holding it — Enter names the group, Escape or a
   * click elsewhere leaves it; dragged, the head takes the group along.
   * @param {string} name
   */
  const groupHead = (name) => {
    const label = h('button', { className: 'herdr-group-label', text: name, title: 'Press to rename the group, drag to move it', attrs: { type: 'button' } });
    const head = h('div', { className: 'herdr-group', attrs: { 'data-group': name } }, [label, groupButtons(name)]);
    label.addEventListener('click', () => {
      if (busy) return;
      busy = true;
      const box = h('input', { className: 'herdr-group-name', attrs: { type: 'text', maxlength: '60', 'aria-label': 'Name of the group' } });
      box.value = name;
      const labelAnew = () => [...workspacesList.querySelectorAll('.herdr-group-label')].find((one) => one.textContent === name);
      overlays.open(box, { insteadOf: head, closesOn: 'click', onClose: redraw, openerAnew: labelAnew });
      askName(box, {
        within: box,
        send: () => (box.value.trim() === '' || box.value === name ? undefined : renameGroup(name, box.value)),
        refused: 'The group stayed as it was.',
      }, overlays);
    });
    return head;
  };
  /** The head of the workspaces in no group: nothing to rename or move. */
  const restHead = () => h('div', { className: 'herdr-group rest' }, [h('span', { className: 'herdr-group-label', text: 'No group' }), groupButtons(undefined)]);

  /**
   * A click on the open row — it is open already — shows its buttons in place of its status, a row of a link no more
   * while they are shown; another click on it hides them. A click on a row not open opens it.
   * @param {HTMLElement} row
   * @param {string} textSelector — the row's name part, which naming turns into a box
   * @param {RowSubject} subject
   */
  const offerChanges = (row, textSelector, subject) => {
    row.addEventListener('click', (event) => {
      if (!row.classList.contains('selected')) return;
      event.preventDefault();
      if (busy) return;
      const dressed = h('div', { className: `${row.className} herdr-row-dressed` });
      const style = row.getAttribute('style');
      if (style !== null) dressed.setAttribute('style', style);
      const status = row.querySelector(':scope > .herdr-status');
      dressed.append(...[...row.childNodes].filter((child) => child !== status));
      const naming = iconButton('herdr-row-rename', 'edit', subject.names);
      const closing = iconButton('herdr-row-close', 'cross', subject.closes);
      // hidden from the list — an idle session until its agent changes state, a workspace until shown again — or shown
      // there again
      const hide = subject.hiding;
      const hiding = hide === undefined ? undefined : hide.way === 'hide' ? iconButton('herdr-row-hide', 'hide', hide.title) : iconButton('herdr-row-show', 'eye', hide.title);
      // its agent's lamp kept lit to come back to, until the mark is taken off or the agent changes state
      const keep = subject.keep;
      const lit = keep?.lit() === true;
      const keeping = keep === undefined ? undefined : iconButton('herdr-row-keep', 'later', lit ? 'Let its lamp go out: no need to come back' : 'Keep its lamp lit, to come back to later (Ctrl+Q)');
      keeping?.setAttribute('aria-pressed', String(lit));
      const grouping = subject.grouping;
      const groupButton = grouping === undefined ? undefined : iconButton('herdr-row-group', 'layers', 'Put this workspace in a group');
      const actions = h('span', { className: 'herdr-row-actions' }, [...(keeping === undefined ? [] : [keeping]), naming, ...(groupButton === undefined ? [] : [groupButton]), ...(hiding === undefined ? [] : [hiding]), closing]);
      dressed.append(actions);
      dressed.addEventListener('click', (again) => {
        const on = again.target instanceof window.HTMLElement ? again.target.closest('button, input') : null;
        if (on === null && !busy) overlays.close(dressed);
      });
      naming.addEventListener('click', () => {
        const text = dressed.querySelector(textSelector);
        if (text !== null) startNaming(dressed, text, subject);
      });
      closing.addEventListener('click', () => startClosing(dressed, actions, subject));
      groupButton?.addEventListener('click', () => {
        if (!busy && grouping !== undefined) startGrouping(dressed, grouping);
      });
      hiding?.addEventListener('click', () => {
        hiding.disabled = true;
        void hide?.change().then(() => overlays.close(dressed));
      });
      keeping?.addEventListener('click', () => {
        keep?.toggle();
        overlays.close(dressed);
      });
      const list = row.parentElement;
      openRow = dressed;
      overlays.open(dressed, {
        insteadOf: row,
        closesOn: 'escape',
        onClose: () => {
          openRow = undefined;
          redraw();
        },
        openerAnew: () => list?.querySelector('.selected'),
      });
    });
  };
  /**
   * A click on the open row's icon — a second click, the first opened it, as for its buttons — opens the icons to pick
   * from under it, no naming first: the one picked is the row's at once. The lists stay as they are meanwhile. A click on
   * the icon of a row not open opens the row.
   * @param {HTMLElement} row
   * @param {RowSubject} subject
   */
  const offerIcon = (row, subject) => {
    const shown = row.querySelector(':scope > .workspace-icon');
    const rowIcon = subject.icon;
    if (!(shown instanceof window.HTMLElement) || rowIcon === undefined) return;
    shown.addEventListener('click', (event) => {
      if (!row.classList.contains('selected')) return;
      event.preventDefault();
      event.stopPropagation();
      if (busy) return;
      busy = true;
      openIconPalette({
        from: shown,
        hue: row.style.getPropertyValue('--workspace-hue'),
        icons: rowIcon.atHand,
        lucide: { tags: rowIcon.tags },
        onChoose: (chosen) => void renameWith(subject, withIcon(splitTabIcon(subject.label).name, chosen)).then(redraw),
        onAway: goOn,
      }, overlays);
    });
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
    if (item?.kind === 'group' && item.name !== undefined) await moveGroup(item.name, groupDroppedBefore(items, item.name, place, groups));
    if (item?.kind === 'workspace') {
      const { id, group } = item.workspace;
      const to = workspaceDropped(items, place, all);
      const from = all.indexOf(id);
      if (to.place !== from && to.place !== from + 1) await moveWorkspace(id, to.place);
      if (to.group !== group) await groupWorkspace(id, to.group);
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
    onto: ontoOtherWorkspace({ elementAt, layout: () => given?.layout, moveToWorkspace, done: redraw }),
  });
  const newButton = h('button', { className: 'icon-button herdr-workspace-new', title: 'New herdr workspace', attrs: { type: 'button', 'aria-label': 'New workspace', 'aria-expanded': 'false' } }, [icon('plus')]);
  const closeForm = () => overlays.close(slot);
  const startForm = () => {
    const name = h('input', { className: 'herdr-new-name', attrs: { type: 'text', maxlength: '60', placeholder: 'Name', 'aria-label': 'Name of the new workspace' } });
    const folder = h('input', { className: 'herdr-new-folder', attrs: { type: 'text', placeholder: folderExample(separator()), spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Folder of the new workspace' } });
    // no name given — or only the one the folder gave — follows the folder chosen
    let fromFolder = '';
    const followFolder = () => {
      if (name.value !== '' && name.value !== fromFolder) return;
      fromFolder = workspaceNameOf(folder.value);
      name.value = fromFolder;
    };
    const error = h('div', { className: 'herdr-new-error', attrs: { role: 'alert' } });
    // a folder that is not there: offered to be made, the workspace opened there as it was asked for
    const create = h('button', { className: 'herdr-new-create', text: 'Create the folder', attrs: { type: 'button', hidden: '' } });
    /** What was to start in the workspace refused for its folder: the same starts once the folder is made. */
    /** @type {import('../model/herdr-commands.js').TabStart} */
    let refusedStart = 'shell';
    const choices = offerFolders({
      folders,
      foldersThere,
      foldersOnDisk,
      box: folder,
      onChange: () => {
        followFolder();
        // the offer was for the folder typed before
        create.hidden = true;
      },
    });
    let sending = false;
    /** @param {import('../model/herdr-commands.js').TabStart} start @param {'refuse' | 'create'} missing */
    const submit = async (start, missing) => {
      if (sending) return;
      sending = true;
      form.classList.add('sending');
      error.textContent = '';
      create.hidden = true;
      const outcome = await createWorkspace(name.value, folder.value, start, missing);
      sending = false;
      form.classList.remove('sending');
      if (outcome.ok) {
        closeForm();
        open(outcome.target);
        return;
      }
      error.textContent = newWorkspaceRefusals[outcome.error];
      if (outcome.error === 'no-folder') {
        refusedStart = start;
        create.hidden = false;
      }
      (outcome.error === 'empty' ? name : folder).focus();
    };
    create.addEventListener('click', () => void submit(refusedStart, 'create'));
    // what to start there, and Cancel: icons named on hover, as in a new tab's choices — they fit on one line in a
    // narrow sidebar
    /** @param {string} className @param {string} label @param {import('../model/herdr-commands.js').TabStart} start */
    const choice = (className, label, start) => {
      const button = drawnButton(className, startMark(start), label);
      button.addEventListener('click', () => void submit(start, 'refuse'));
      return button;
    };
    const cancel = iconButton('herdr-new-cancel', 'cross', 'Cancel (Esc)');
    cancel.addEventListener('click', closeForm);
    // the folder first: the name follows it
    const form = h('div', { className: 'herdr-new-workspace' }, [folder, choices, name, h('div', { className: 'herdr-new-actions' }, [choice('herdr-new-shell', 'Terminal', 'shell'), choice('herdr-new-claude', 'Claude Code (Enter)', 'claude'), ...(given?.layout.claudeGpt === true ? [choice('herdr-new-gpt', 'Claude GPT', 'claude-gpt')] : []), choice('herdr-new-codex', 'Codex', 'codex'), ...(given?.layout.agy === true ? [choice('herdr-new-agy', 'Antigravity CLI', 'agy')] : []), cancel]), error, create]);
    // Enter starts Claude Code there
    form.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target instanceof window.HTMLInputElement) void submit('claude', 'refuse');
    });
    slot.replaceChildren(form);
    overlays.open(slot, { opener: newButton, closesOn: 'escape', onClose: () => slot.replaceChildren() });
    folder.focus();
  };
  newButton.addEventListener('click', () => (slot.hidden ? startForm() : closeForm()));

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
      void showHidden().then((outcome) => {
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
    const button = h('button', { className: 'herdr-workspaces-hidden', text: `${hidden.length} hidden`, title: hiddenOpen ? 'Put the hidden workspaces away' : 'Show the workspaces hidden from the list', attrs: { type: 'button', 'aria-expanded': String(hiddenOpen) } });
    button.addEventListener('click', () => {
      hiddenOpen = !hiddenOpen;
      shown = '';
      if (given !== undefined) sidebar.render(given.layout, given.opened, given.search, given.seen);
    });
    const rows = hiddenOpen ? hidden.map(rowOf) : [];
    for (const row of rows) row.classList.add('herdr-workspace-hidden');
    return [button, ...rows];
  };
  /** The button that names the order the sessions are listed in; a press goes to the other, the list drawn anew. */
  const orderButton = () => {
    const now = sessionOrder.value();
    const titles = {
      lamps: 'The sessions with their lamp lit first — at work, waiting, done, kept — then the idle; press for the latest change first',
      activity: 'The latest change first, lamps or not; press for the sessions with their lamp lit first',
    };
    const button = h('button', { className: 'herdr-order', text: now === 'lamps' ? 'Lamps first' : 'Latest first', title: titles[now], attrs: { type: 'button' } });
    button.addEventListener('click', () => {
      sessionOrder.choose(now === 'lamps' ? 'activity' : 'lamps');
      shown = '';
      if (given !== undefined) sidebar.render(given.layout, given.opened, given.search, given.seen);
    });
    return button;
  };
  const sidebar = {
    newButton,
    /**
     * A session's row — or a terminal's — as the list draws it, for the tab switcher: its robots go on with their story
     * from where the list's are, rather than starting it anew.
     * @param {{ workspace: import('../model/herdr.js').HerdrWorkspace, tab: import('../model/herdr.js').HerdrTab, pane: import('../model/herdr.js').HerdrPane }} where
     * @param {import('../model/lamps.js').SeenPanes} seen — the answers seen, the lamps out
     * @returns {HTMLElement}
     */
    rowOf(where, seen) {
      const row = h('span', { className: 'herdr-tab' }, paneRowParts(where, lampOf(clock, where.pane.id, where.workspace.number, paneLamp(where.pane, seen))));
      tintByWorkspace(row, where.workspace.label);
      return row;
    },
    /**
     * @param {import('../model/herdr.js').HerdrLayout} layout
     * @param {import('../model/herdr.js').Opened | undefined} opened
     * @param {string} search — the search box text
     * @param {import('../model/lamps.js').SeenPanes} seen — the answers seen, the lamps out
     */
    render(layout, opened, search, seen) {
      given = { layout, opened, search, seen };
      if (busy) return;
      // the lists leave out the groups hidden and, narrowed to a folder, what is open outside it
      const workspaces = searchLayout(withoutOutside(layout.workspaces), search);
      const sessions = sessionsByActivity(layout.workspaces, search, seen, sessionOrder.value());
      const place = opened === undefined ? undefined : placeOf(layout, opened);
      const look = JSON.stringify([workspaces, layout.groups, groupsShown.value(), sessions.map(({ pane }) => pane.id), [...seen], hiddenOpen]);
      const pick = JSON.stringify([place?.workspace.id, opened]);
      // the buttons are the open row's as it was drawn: they go as herdr has news, or another row is the open one, and the
      // lists are drawn anew as they close
      if (openRow !== undefined && (look !== shown || pick !== picked)) return overlays.close(openRow);
      if (look === shown) {
        // the same rows: only which one is open moves — made anew, a long list and its robots cost a phone a moment
        if (pick !== picked) markOpen(place, opened);
        picked = pick;
        return;
      }
      shown = look;
      picked = pick;
      workspaceRows = [];
      sessionRows = [];
      /** @param {import('../model/herdr.js').HerdrWorkspace} workspace */
      const workspaceRow = (workspace) => {
        const row = link(workspaceTarget(workspace), 'herdr-workspace', [
          h('span', { className: 'herdr-number', text: String(workspace.number) }),
          ...workspaceIconOf(workspace.icon),
          h('span', { className: 'herdr-name', text: workspaceName(workspace) }),
          ...voiceLamp(workspace.tabs.flatMap((tab) => tab.panes)),
          lampOf(clock, workspace.id, workspace.number, groupLamp(workspace.status, workspace.tabs.flatMap((tab) => tab.panes), seen)),
        ]);
        workspaceRows.push({ row, workspace });
        row.dataset.workspace = workspace.id;
        tintByWorkspace(row, workspace.label);
        /** @type {RowSubject} */
        const subject = {
          label: workspace.label,
          icon: { atHand: iconsAtHand(recentIcons(), workspaceIcons), current: workspace.icon, setIcon: (icon) => setWorkspaceIcon(workspace.id, icon), tags: iconTags },
          rename: (label) => renameWorkspace(workspace.id, label),
          close: () => closeWorkspace(workspace.id),
          hiding:
            workspace.hidden === true
              ? { way: 'show', change: () => showWorkspace(workspace.id), title: 'Show this workspace in the list again' }
              : { way: 'hide', change: () => hideWorkspace(workspace.id), title: 'Hide this workspace from the list, open as it is: it comes back while an agent of it waits for you' },
          keep: undefined,
          grouping: { now: workspace.group, put: (group) => groupWorkspace(workspace.id, group) },
          idPrefix: undefined,
          names: 'Name this workspace',
          closes: 'Close the workspace: what runs in its tabs stops',
        };
        offerChanges(row, '.herdr-name', subject);
        offerIcon(row, subject);
        return row;
      };
      // the workspaces hidden are left out — one whose agent waits is in its place — counted at the list's end, whose
      // press shows them under it
      const { listed: listedWorkspaces, hidden: hiddenWorkspaces } = workspacesShown(workspaces, seen);
      const groups = layout.groups ?? [];
      const items = groupedItems(listedWorkspaces, groups, groupsShown.value().kind === 'all' ? 'among-groups' : 'always');
      workspacesDrawn = { items, all: layout.workspaces.map((workspace) => workspace.id), groups };
      const list = [...items.map((item) => (item.kind === 'workspace' ? workspaceRow(item.workspace) : item.name === undefined ? restHead() : groupHead(item.name))), ...hiddenAtEnd(hiddenWorkspaces, workspaceRow)];
      // the sessions their user hid while idle are left out, until their agents change state
      const listed = sessions.filter(({ pane }) => pane.hidden !== true);
      const rows = listed.map(({ workspace, tab, pane }) => {
        const row = link(pane.session === undefined ? `#/pane/${pane.id}` : `#/${pane.session}`, 'herdr-tab', paneRowParts({ workspace, tab, pane }, lampOf(clock, pane.id, workspace.number, paneLamp(pane, seen))));
        sessionRows.push({ row, pane });
        row.dataset.tab = tab.id;
        tintByWorkspace(row, workspace.label);
        offerChanges(row, '.herdr-tab-text', {
          label: givenName(workspace, tab),
          icon: undefined,
          idPrefix: idPrefixOf(tab),
          rename: (label) => renameTab(tab.id, label),
          close: () => closeTab(tab.id),
          // a lamp out may be one turned off, its agent at work: only an agent at rest is hidden
          hiding: paneLamp(pane, seen) === 'idle' && (pane.status === 'idle' || pane.status === 'done') ? { way: 'hide', change: () => hidePane(pane.id), title: 'Hide until its agent changes state' } : undefined,
          keep: pane.lamps === 'off' ? undefined : { lit: () => keptLit(pane), toggle: () => keepLit(pane) },
          grouping: undefined,
          names: 'Name its tab',
          closes: 'Close its tab: what runs in it stops',
        });
        return row;
      });
      markOpen(place, opened);
      workspacesList.replaceChildren(...list);
      head.replaceChildren(`Sessions · ${listed.length}`, orderButton(), ...hiddenShown(sessions.length - listed.length));
      tabsList.replaceChildren(...rows);
    },
  };
  return sidebar;
}
