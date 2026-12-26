// @ts-check
// The tabs of the workspace of what the page shows, above it, to switch between; the open one to name, to close, and more.
import { agentPaneOf, idPrefixOf, placeAmongAll, placeOf, splitIdPrefix, tabName, tabTarget, withIdPrefix, workspaceName } from '../model/herdr.js';
import { groupLamp } from '../model/lamps.js';
import { iconsAtHand } from '../model/recent-icons.js';
import { labelWithIcon, splitTabIcon, tabIcons, workspaceIcons } from '../model/tab-icon.js';
import { workspaceHue } from '../model/workspace-color.js';
import { h, link } from './dom.js';
import { ontoOtherWorkspace } from './drag-onto-workspace.js';
import { allowDragging } from './drag-order.js';
import { folderExample, offerFolders } from './folder-offers.js';
import { lampOf, voiceLamp } from './herdr-lamps.js';
import { askName, givenName, idPrefixToggle, renameWith, withIcon } from './herdr-naming.js';
import { drawnButton, iconButton } from './icon-button.js';
import { createIconPicker, openIconPalette } from './icon-picker.js';
import { emojiIcon, icon } from './icons.js';
import { alongBar, underButton } from './placing.js';
import { startMark } from './start-buttons.js';
import { createWorkClock } from './work-clock.js';
import { workspaceIconOf } from './workspace-icon.js';

/**
 * @typedef {import('../model/herdr-commands.js').Done} TabChange
 * @typedef {{ keptLit: (pane: import('../model/herdr.js').HerdrPane) => boolean, keepLit: (pane: import('../model/herdr.js').HerdrPane) => void, rename: (tabId: string, label: string) => Promise<import('../model/herdr-commands.js').Done>, close: (tabId: string) => Promise<import('../model/herdr-commands.js').Done>, setLamps: (tabId: string, lamps: 'on' | 'off') => Promise<import('../model/herdr-commands.js').Done>, move: (tabId: string, place: number) => Promise<import('../model/herdr-commands.js').Done>, open: (target: string) => void, create: (besideTab: string, start: import('../model/herdr-commands.js').TabStart, label: string | undefined, folder: string | undefined) => Promise<import('../model/herdr-commands.js').NewTab>, duplicate: (tabId: string) => Promise<import('../model/herdr-commands.js').NewTab>, renameWorkspace: (workspaceId: string, label: string) => Promise<TabChange>, setWorkspaceIcon: (workspaceId: string, icon: string | undefined) => Promise<TabChange>, iconTags: () => Promise<Readonly<Record<string, readonly string[]>>>, corner: HTMLElement, recentIcons: () => readonly string[], moveToWorkspace: (tabId: string, workspaceId: string) => Promise<TabChange>, elementAt: (x: number, y: number) => Element | undefined, folders: () => readonly string[], foldersThere: (folders: readonly string[]) => Promise<readonly string[] | undefined>, foldersOnDisk: (typed: string) => Promise<readonly string[]>, separator: () => import('../model/folders.js').PathSeparator }} TabActions
 *   — keptLit: whether an agent is kept lit to come back to now; keepLit: it marked so, or its mark taken off
 *   (model/lamps.js); rename, close, setLamps, move, create and duplicate resolve once the page shows the change;
 *   setLamps: all the tab's lamps turned off, or on again; move: to a place between the tabs as they stand, 0 before the first; duplicate: a copy of the tab, the session in it forked;
 *   open goes to a page address; renameWorkspace, setWorkspaceIcon and iconTags: the workspace's icon picked from the
 *   bar's head; corner: what stands at the bar's right end, after the tabs — how busy the computer is; moveToWorkspace: a
 *   tab dragged off the bar onto another workspace's row in the sidebar goes there, resolved once the page shows it;
 *   elementAt: what the page shows at a point — where the drag is; create: folder — the one the new tab opens in, as
 *   typed; none: the open tab's; folders, foldersThere, foldersOnDisk and separator: the folders offered for it, as for
 *   a new workspace (createHerdrSidebar)
 */

/**
 * What runs in a tab, under its name: the session's title for Claude Code, else the agent or the terminal's title.
 * @param {import('../model/herdr.js').HerdrTab} tab
 * @returns {string}
 */
function tabContent(tab) {
  const pane = tab.panes.find((one) => one.session !== undefined) ?? tab.panes[0];
  if (pane === undefined) return '';
  const what = pane.agent === undefined || pane.agent === 'claude' ? undefined : pane.agent;
  return [what, pane.title].filter((part) => part !== undefined && part !== '').join(' · ');
}

/**
 * The tabs of the open session's or terminal's herdr workspace, above it. A second click on the open tab shows its
 * buttons: its agent's lamp can be kept lit to come back to, all its lamps turned off, its icon picked at once, it can
 * be named — a tab nobody named goes by its number — duplicated, a new tab opened beside it, as "+" opens one, and it can be closed, which
 * stops what runs in it, so closing asks first; the page then stays in the
 * workspace, on the tab after the closed one, or before it when it was the last. "+" opens a tab beside the open one —
 * a terminal, or Claude Code — and the page goes to it.
 * @param {TabActions} actions
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createTabBar({ keptLit, keepLit, rename, close, setLamps, move, open, create, duplicate, renameWorkspace, setWorkspaceIcon, iconTags, corner, recentIcons, moveToWorkspace, elementAt, folders, foldersThere, foldersOnDisk, separator }, overlays) {
  /** How long each tab has been at work: its robots' story goes on across redrawing. */
  const clock = createWorkClock(() => Date.now());
  const element = h('nav', { className: 'herdr-tab-bar', attrs: { 'aria-label': 'herdr tabs', hidden: '' } });
  // the tabs scroll sideways in a strip of their own, beside the corner — not under it, where it hid the last of them
  const strip = h('span', { className: 'herdr-tab-strip' });
  // tabs that do not fit scroll sideways under the mouse wheel; tabs that fit leave the wheel to the page
  strip.addEventListener(
    'wheel',
    (event) => {
      if (strip.scrollWidth <= strip.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    },
    { passive: false },
  );
  let shown = '';
  /** What the bar was given last: shown once naming or closing is over. */
  /** @type {{ layout: import('../model/herdr.js').HerdrLayout, opened: import('../model/herdr.js').Opened | undefined, seen: import('../model/lamps.js').SeenPanes } | undefined} */
  let given;
  /** While the open tab is being named or closed the bar stays as it is: a look at herdr every few seconds would undo the typing. */
  let busy = false;
  /** Names the open tab as drawn last, as its ✎ does; none while no tab is open. */
  /** @type {(() => void) | undefined} */
  let nameOpen;
  /** Opens a new tab's form beside the open tab as drawn last, as "+" does; none while no tab is open. */
  /** @type {(() => void) | undefined} */
  let addBeside;
  /** The open tab as drawn last. */
  /** @type {{ id: string, chip: HTMLElement } | undefined} */
  let openTab;
  /**
   * What opens under the open tab once it is clicked again: its buttons, or in their place its name's box or a new tab's
   * form. It stands in the bar, not in the strip, which would cut it off.
   */
  const popup = h('div', { className: 'herdr-tab-actions', attrs: { role: 'menu', 'aria-label': 'This tab', hidden: '' } });
  /**
   * The popup opened under the open tab, or told where the tab is now, and what else has changed.
   * @param {Pick<import('./overlays.js').Opening, 'closesOn' | 'onClose'>} [how]
   */
  const openPopup = (how = {}) => {
    if (openTab !== undefined) overlays.open(popup, { ...how, ...alongBar(openTab.chip, 0), openerAnew: () => openTab?.chip });
  };

  /**
   * The popup as herdr is at what one of its buttons asks: a press elsewhere leaves it open meanwhile, for it tells when
   * that came to nothing (tellFailed).
   */
  const waitInPopup = () => openPopup({ closesOn: 'escape' });
  /**
   * Said under the open tab's buttons that one of them came to nothing, while they are still those it was pressed among.
   * @param {HTMLElement} button
   * @param {string} words
   */
  const tellFailed = (button, words) => {
    if (!popup.contains(button)) return;
    popup.querySelector('.herdr-tab-failed')?.remove();
    popup.append(h('span', { className: 'herdr-tab-failed', text: words }));
    if (!popup.hidden) openPopup({ closesOn: 'press' });
  };

  /** The bar follows herdr again: drawn anew only for what changed meanwhile. */
  const goOn = () => {
    busy = false;
    bar.refresh();
  };
  /** The bar drawn anew whatever herdr has now: what took the place of the popup's buttons has ended. */
  const redraw = () => {
    shown = '';
    goOn();
  };
  const finish = () => {
    overlays.close(popup);
    redraw();
  };
  /** The tabs in the bar as drawn last, and all their workspace has, by their ids: narrowed to a folder, the bar leaves some out. */
  /** @type {{ shown: readonly string[], all: readonly string[] }} */
  let tabsDrawn = { shown: [], all: [] };
  // a tab dragged to another place among them, or onto another workspace in the sidebar: the bar stays as it is while it
  // is dragged and moved
  allowDragging(element, {
    items: () => [...element.querySelectorAll('.herdr-chip')].filter((chip) => chip instanceof window.HTMLElement),
    axis: 'x',
    grip: undefined,
    scroller: strip,
    idOf: (chip) => chip.dataset.tab,
    canStart: () => !busy,
    onStart: () => {
      busy = true;
    },
    onDrop: (tabId, place) => void move(tabId, placeAmongAll(tabsDrawn.shown, tabsDrawn.all, place)).then(finish),
    onCancel: finish,
    onto: ontoOtherWorkspace({ elementAt, layout: () => given?.layout, moveToWorkspace, done: finish }),
  });

  /**
   * The icon of the workspace at the head of its tabs: a press opens its icons to pick from — on a phone a press on the
   * workspace's row in the sidebar goes to it. The bar stays as it is meanwhile.
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @returns {HTMLButtonElement[]} — none for a workspace without an icon
   */
  const workspaceIconButton = (workspace) => {
    const drawn = workspaceIconOf(workspace.icon);
    if (drawn.length === 0) return [];
    const button = h('button', { className: 'herdr-chip-icon', title: 'Icon of the workspace', attrs: { type: 'button', 'aria-label': 'Icon of the workspace' } }, drawn);
    button.addEventListener('click', () => {
      if (busy) return;
      busy = true;
      const subject = {
        label: workspace.label,
        rename: (/** @type {string} */ label) => renameWorkspace(workspace.id, label),
        icon: { atHand: iconsAtHand(recentIcons(), workspaceIcons), current: workspace.icon, setIcon: (/** @type {string | undefined} */ chosen) => setWorkspaceIcon(workspace.id, chosen), tags: iconTags },
      };
      openIconPalette({
        from: button,
        hue: String(workspaceHue(workspace.label)),
        icons: subject.icon.atHand,
        lucide: { tags: subject.icon.tags },
        onChoose: (chosen) => void renameWith(subject, withIcon(splitTabIcon(workspace.label).name, chosen)).then(finish),
        onAway: goOn,
      }, overlays);
    });
    return [button];
  };

  /**
   * The open tab's agent's lamp kept lit to come back to later — as the session's row in the sidebar keeps it — or,
   * pressed while lit, let go out.
   * @param {import('../model/herdr.js').HerdrPane} pane — the tab's agent's
   * @returns {HTMLButtonElement}
   */
  const keepButton = (pane) => {
    const name = h('span', { className: 'herdr-tab-item-name' });
    const button = h('button', { className: 'herdr-tab-item herdr-tab-keep', attrs: { type: 'button', role: 'menuitem' } }, [icon('later'), name, h('kbd', { className: 'herdr-tab-item-key', text: 'Ctrl+Q' })]);
    const show = () => {
      const lit = keptLit(pane);
      button.title = lit ? 'Let its lamp go out: no need to come back' : 'Keep its lamp lit, to come back to later (Ctrl+Q)';
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', String(lit));
      name.textContent = lit ? 'Let its lamp go out' : 'Keep its lamp lit';
    };
    show();
    button.addEventListener('click', () => {
      keepLit(pane);
      show();
    });
    return button;
  };

  /**
   * All the tab's lamps turned off, or on again: the bar, drawn anew with them so, names its button by what it does then;
   * not done, it is told beside the tab's buttons.
   * @param {HTMLButtonElement} button
   * @param {import('../model/herdr.js').HerdrTab} tab
   */
  const turnLamps = (button, tab) => {
    button.disabled = true;
    void setLamps(tab.id, tab.lamps === 'off' ? 'on' : 'off').then((outcome) => {
      button.disabled = false;
      if (!outcome.ok) tellFailed(button, 'Its lamps stayed as they were.');
    });
  };

  /**
   * The tab's popup gives its buttons' place to a box with its name, under the tab, which stays shown.
   * @param {import('../model/herdr.js').HerdrTab} tab
   * @param {string} given — the name it was given, none for a tab nobody named
   */
  const startNaming = (tab, given) => {
    busy = true;
    const box = h('input', { className: 'herdr-tab-name', attrs: { type: 'text', maxlength: '60', placeholder: 'Tab name', 'aria-label': `Name of tab ${tab.label}` } });
    const named = splitTabIcon(given);
    // its session's id ahead of its name or not
    const prefix = idPrefixOf(tab);
    const split = prefix === undefined ? { prefixed: false, name: named.name } : splitIdPrefix(named.name, prefix);
    box.value = split.name;
    const idToggle = prefix === undefined ? undefined : idPrefixToggle({ prefix, pressed: split.prefixed, className: 'herdr-tab-id-prefix' });
    const picker = createIconPicker(named.icon, box, { icons: iconsAtHand(recentIcons(), tabIcons), title: 'Icon of the tab', lucide: undefined }, overlays);
    const typed = () => labelWithIcon(picker.icon(), prefix !== undefined && idToggle?.on() === true ? withIdPrefix(prefix, box.value) : box.value);
    const before = typed();
    popup.replaceChildren(h('div', { className: 'herdr-tab-naming' }, [picker.element, ...(idToggle === undefined ? [] : [idToggle.element]), box]));
    openPopup({ closesOn: 'click', onClose: redraw });
    askName(box, {
      within: popup,
      send: () => {
        const label = typed();
        return label === '' || label === before ? undefined : rename(tab.id, label);
      },
      refused: 'herdr did not rename the tab.',
    }, overlays);
  };

  /**
   * The Close item gives way to the question whether to close the tab, right in the menu, its other items staying.
   * @param {HTMLElement} item — the Close item of the tab's popup
   * @param {import('../model/herdr.js').HerdrTab} tab
   * @param {readonly import('../model/herdr.js').HerdrTab[]} tabs — the tabs in the bar: the page goes to the one beside it
   */
  const startClosing = (item, tab, tabs) => {
    const at = tabs.findIndex((known) => known.id === tab.id);
    const neighbour = tabs[at + 1] ?? tabs[at - 1];
    busy = true;
    // the item asks in its own row: Close — the title tells what that stops — or Keep
    const yes = h('button', { className: 'herdr-tab-confirm-close', text: 'Close', title: 'Close the tab: what runs in it stops', attrs: { type: 'button' } });
    const no = h('button', { className: 'herdr-tab-confirm-cancel', text: 'Keep', title: 'Keep the tab (Esc)', attrs: { type: 'button' } });
    const question = h('span', { className: 'herdr-tab-item-name', text: 'Close this tab?' });
    no.addEventListener('click', () => overlays.close(asking));
    yes.addEventListener('click', () => {
      yes.disabled = true;
      // it tells when herdr did not: a press elsewhere leaves it open meanwhile
      overlays.open(asking, { closesOn: 'escape' });
      void close(tab.id).then((outcome) => {
        if (outcome.ok) {
          const target = neighbour === undefined ? undefined : tabTarget(neighbour);
          finish();
          if (target !== undefined) open(target);
          return;
        }
        // left meanwhile, there is no one to tell
        if (!asking.isConnected) return;
        overlays.open(asking, { closesOn: 'press' });
        yes.disabled = false;
        question.classList.add('failed');
        question.textContent = 'herdr did not close the tab.';
      });
    });
    const asking = h('div', { className: 'herdr-tab-item herdr-tab-closing', attrs: { role: 'alertdialog', 'aria-label': 'Close the tab' } }, [icon('cross'), question, yes, no]);
    // the tab kept, the Close item is back in its place, the menu still open
    overlays.open(asking, { insteadOf: item, onClose: goOn, openerAnew: () => popup.querySelector('.herdr-tab-close') });
    yes.focus();
  };

  /**
   * herdr opens the tab's copy — the session in it forked — and the page goes to it; a copy not opened is told beside
   * the tab's buttons.
   * @param {HTMLButtonElement} button
   * @param {import('../model/herdr.js').HerdrTab} tab
   */
  const startDuplicating = (button, tab) => {
    busy = true;
    button.disabled = true;
    waitInPopup();
    void duplicate(tab.id).then((outcome) => {
      if (outcome.ok) {
        finish();
        open(outcome.target);
        return;
      }
      busy = false;
      button.disabled = false;
      tellFailed(button, 'herdr did not open a copy.');
    });
  };

  /**
   * The tab's icon picked from its buttons, no naming first: the icons open under it — the emoji only, which its name in
   * herdr holds — the one picked goes ahead of the tab's name, the name kept, ✕ takes it off; one herdr does not take is
   * told beside the buttons.
   * @param {HTMLButtonElement} button
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @param {import('../model/herdr.js').HerdrTab} tab
   */
  const startPickingIcon = (button, workspace, tab) => {
    busy = true;
    const named = givenName(workspace, tab);
    openIconPalette({
      from: button,
      hue: String(workspaceHue(workspace.label)),
      icons: iconsAtHand(recentIcons(), tabIcons),
      lucide: undefined,
      onChoose: (chosen) => {
        const label = labelWithIcon(chosen, splitTabIcon(named).name);
        // nothing to name the tab by, or the name it has already: nothing to send
        if (label === '' || label === named) return finish();
        waitInPopup();
        void rename(tab.id, label).then((outcome) => {
          if (outcome.ok) return finish();
          busy = false;
          tellFailed(button, 'herdr did not change the icon.');
        });
      },
      onAway: goOn,
    }, overlays);
  };

  /**
   * The box of the folder a new tab opens in, over the page under its button, the folders to pick from under it (as for a
   * new workspace). Escape drops what was typed; put away any other way, the folder in it is kept, and Enter starts
   * Claude Code there, as it does from the name's box.
   * @param {HTMLElement} from — its button
   * @param {string} shown — the folder in the box as it opens
   * @param {{ onKept: (typed: string) => void, onDropped: () => void, onEnter: () => void }} told
   * @returns {HTMLElement} — closed by who opened it, what is in it is kept
   */
  const openTabFolder = (from, shown, { onKept, onDropped, onEnter }) => {
    const box = h('input', { className: 'herdr-tab-folder-box', attrs: { type: 'text', placeholder: folderExample(separator()), spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Folder of the new tab' } });
    box.value = shown;
    const holder = h('div', { className: 'herdr-tab-folder' }, [box, offerFolders({ folders, foldersThere, foldersOnDisk, box, onChange: () => undefined })]);
    box.addEventListener('keydown', (event) => {
      // the keys typed in it are not the page's, but for Escape: it is the page that has this box closed (overlays.js)
      if (event.key !== 'Escape') event.stopPropagation();
      if (event.key !== 'Enter') return;
      event.preventDefault();
      onEnter();
    });
    overlays.open(holder, { ...underButton(from), onClose: (by) => (by === 'escape' ? onDropped() : onKept(box.value)) });
    box.focus();
    box.select();
    return holder;
  };

  /**
   * The strip's "+", Alt+T and New tab beside all open the form below the selected tab.
   * @param {import('../model/herdr.js').HerdrTab} beside — the open tab
   */
  const startAdding = (beside) => {
    if (busy || openTab === undefined) return;
    busy = true;
    const message = h('span', { className: 'herdr-tab-new-failed', attrs: { hidden: '' } });
    const name = h('input', { className: 'herdr-tab-name herdr-tab-new-name', attrs: { type: 'text', maxlength: '60', placeholder: 'New tab name', 'aria-label': 'Name of the new tab' } });
    const picker = createIconPicker(undefined, name, { icons: iconsAtHand(recentIcons(), tabIcons), title: 'Icon of the tab', lucide: undefined }, overlays);
    // the folder it opens in, as typed: none — the open tab's, the box left as it opened or emptied
    /** @type {string | undefined} */
    let folder;
    const folderButton = drawnButton('herdr-tab-new-folder', icon('folder'), 'Folder');
    const showFolder = () => {
      const label = folder === undefined ? `Opens in the open tab's folder${beside.folder === undefined ? '' : `, ${beside.folder}`}: another from here` : `Opens in ${folder}`;
      folderButton.title = label;
      folderButton.setAttribute('aria-label', label);
      folderButton.setAttribute('aria-pressed', String(folder !== undefined));
    };
    showFolder();
    /** The folder's box while it is open. */
    /** @type {HTMLElement | undefined} */
    let folderBox;
    const closeFolder = () => {
      if (folderBox !== undefined) overlays.close(folderBox);
    };
    folderButton.addEventListener('click', () => {
      if (folderBox !== undefined) return closeFolder();
      folderBox = openTabFolder(folderButton, folder ?? beside.folder ?? '', {
        onKept: (typed) => {
          folderBox = undefined;
          const chosen = typed.trim();
          folder = chosen === '' || chosen === beside.folder ? undefined : chosen;
          showFolder();
        },
        onDropped: () => {
          folderBox = undefined;
          name.focus();
        },
        onEnter: () => add('claude'),
      });
    });
    const leave = () => overlays.close(popup);
    /** @param {{ isSending: boolean }} now — while herdr opens the tab a click elsewhere leaves the form open: it may tell why not */
    const showForm = ({ isSending }) => {
      for (const button of choices.querySelectorAll('button')) button.disabled = isSending;
      openPopup({ closesOn: isSending ? 'escape' : 'click', onClose: redraw });
    };
    /** @param {import('../model/herdr-commands.js').TabStart} start */
    const add = (start) => {
      // herdr is opening one already
      if (cancel.disabled) return;
      // a start pressed with the folder's box open takes the folder in it
      closeFolder();
      showForm({ isSending: true });
      const label = labelWithIcon(picker.icon(), name.value.replace(/\s+/g, ' '));
      const asked = folder;
      void create(beside.id, start, label === '' ? undefined : label, asked).then((outcome) => {
        if (outcome.ok) {
          leave();
          open(outcome.target);
          return;
        }
        // left meanwhile, there is no one to tell
        if (!popup.contains(choices)) return;
        showForm({ isSending: false });
        message.hidden = false;
        message.textContent = outcome.error === 'no-folder' ? `No folder ${asked ?? ''}` : 'herdr did not open a tab.';
      });
    };
    /** @param {import('../model/herdr-commands.js').TabStart} start @param {string} text @param {string} className */
    const choice = (start, text, className) => {
      const made = drawnButton(className, startMark(start), text);
      made.addEventListener('click', () => add(start));
      return made;
    };
    name.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      add('claude');
    });
    const cancel = iconButton('herdr-tab-new-cancel', 'cross', 'Cancel (Esc)');
    cancel.addEventListener('click', leave);
    const choices = h('span', { className: 'herdr-tab-confirm' }, [
      picker.element,
      name,
      folderButton,
      choice('shell', 'Terminal', 'herdr-tab-new-shell'),
      choice('claude', 'Claude Code (Enter)', 'herdr-tab-new-claude'),
      ...(given?.layout.claudeGpt === true ? [choice('claude-gpt', 'Claude GPT', 'herdr-tab-new-gpt')] : []),
      choice('codex', 'Codex', 'herdr-tab-new-codex'),
      ...(given?.layout.agy === true ? [choice('agy', 'Antigravity CLI', 'herdr-tab-new-agy')] : []),
      cancel,
      message,
    ]);
    popup.replaceChildren(choices);
    showForm({ isSending: false });
    name.focus();
  };

  const bar = {
    element,
    /**
     * @param {import('../model/herdr.js').HerdrLayout} layout
     * @param {import('../model/herdr.js').Opened | undefined} opened
     * @param {import('../model/lamps.js').SeenPanes} seen — the answers seen, the lamps out
     */
    render(layout, opened, seen) {
      given = { layout, opened, seen };
      if (busy) return;
      const place = opened === undefined ? undefined : placeOf(layout, opened);
      const look = JSON.stringify([place?.workspace, place?.tab.id, [...seen]]);
      if (look === shown) return;
      shown = look;
      element.hidden = place === undefined;
      nameOpen = undefined;
      addBeside = undefined;
      // gone to another tab, its buttons are not this one's
      if (openTab?.id !== place?.tab.id) overlays.close(popup);
      openTab = undefined;
      if (place === undefined) {
        element.replaceChildren();
        return;
      }
      // narrowed to a folder, its tabs and the open one, wherever it is
      const inBar = place.workspace.tabs.filter((tab) => tab.outside !== true || tab.id === place.tab.id);
      tabsDrawn = { shown: inBar.map((tab) => tab.id), all: place.workspace.tabs.map((tab) => tab.id) };
      const chips = inBar.flatMap((tab) => {
        const chip = link(tabTarget(tab), 'herdr-chip', [lampOf(clock, tab.id, place.workspace.number, groupLamp(tab.status, tab.panes, seen)), h('span', { text: tabName(place.workspace, tab) }), ...voiceLamp(tab.panes)]);
        chip.title = tabContent(tab);
        chip.dataset.tab = tab.id;
        chip.draggable = false;
        chip.classList.toggle('selected', tab.id === place.tab.id);
        if (tab.id !== place.tab.id) return [chip];
        const tabIcon = splitTabIcon(givenName(place.workspace, tab)).icon;
        const picking = tabMenuItem({ className: `herdr-tab-icon-pick${tabIcon === undefined ? ' empty' : ''}`, glyph: tabIcon === undefined ? icon('smile') : emojiIcon(tabIcon), name: 'Icon', label: 'Icon of this tab', title: 'Icon of this tab', key: undefined });
        const naming = tabMenuItem({ className: 'herdr-tab-rename', glyph: icon('edit'), name: 'Rename', label: 'Name this tab', title: 'Name this tab (F2)', key: 'F2' });
        const duplicating = tabMenuItem({ className: 'herdr-tab-duplicate', glyph: icon('duplicate'), name: 'Duplicate', label: 'Duplicate this tab', title: 'Duplicate this tab: its session forked into a new one', key: undefined });
        const addingHere = tabMenuItem({ className: 'herdr-tab-add', glyph: icon('plus'), name: 'New tab beside', label: 'New tab beside this one', title: 'New tab beside this one (Alt+T)', key: 'Alt+T' });
        const closing = tabMenuItem({ className: 'herdr-tab-close', glyph: icon('cross'), name: 'Close', label: 'Close this tab', title: 'Close this tab: what runs in it stops, once confirmed', key: undefined });
        const lampsOff = tab.lamps === 'off';
        const lampsTitle = lampsOff ? 'Turn its lamps and its chime on again' : 'Turn all its lamps off, whatever its agent does: out here, in the lists and for its workspace, and no chime as it finishes, until turned on again';
        const turningLamps = tabMenuItem({ className: 'herdr-tab-lamps', glyph: icon(lampsOff ? 'lamp' : 'lamp-off'), name: lampsOff ? 'Turn its lamps on' : 'Turn its lamps off', label: lampsTitle, title: lampsTitle, key: undefined });
        // its agent kept lit to come back to — none for a tab with no agent in it, or with its lamps off
        const agent = lampsOff ? undefined : agentPaneOf(tab);
        popup.replaceChildren(...(agent === undefined ? [] : [keepButton(agent)]), turningLamps, picking, naming, duplicating, addingHere, closing);
        openTab = { id: tab.id, chip };
        // the open tab is open already: a click on it shows its buttons, or puts away what is open under it
        chip.addEventListener('click', (event) => {
          event.preventDefault();
          if (!popup.hidden) overlays.close(popup);
          else if (!busy) openPopup();
        });
        nameOpen = () => startNaming(tab, givenName(place.workspace, tab));
        turningLamps.addEventListener('click', () => turnLamps(turningLamps, tab));
        naming.addEventListener('click', nameOpen);
        picking.addEventListener('click', () => startPickingIcon(picking, place.workspace, tab));
        duplicating.addEventListener('click', () => startDuplicating(duplicating, tab));
        addingHere.addEventListener('click', () => startAdding(tab));
        closing.addEventListener('click', () => startClosing(closing, tab, inBar));
        return [chip];
      });
      const adding = h('button', { className: 'icon-button herdr-tab-new', title: 'New tab beside this one (Alt+T)', attrs: { type: 'button', 'aria-label': 'New tab' } }, [icon('plus')]);
      const besideOpen = () => startAdding(place.tab);
      addBeside = besideOpen;
      adding.addEventListener('click', besideOpen);
      strip.replaceChildren(h('span', { className: 'herdr-chip-workspace' }, [...workspaceIconButton(place.workspace), workspaceName(place.workspace)]), ...chips, adding);
      // the popup stands over the page under its tab wherever it is put: ahead of the strip, the corner left at the end
      element.replaceChildren(popup, strip, corner);
      element.querySelector('.herdr-chip.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (!popup.hidden) openPopup();
    },
    /** Names the open tab, as its ✎ does — F2 on the page; while a tab is being named, closed or dragged, nothing. */
    nameOpenTab() {
      if (!busy) nameOpen?.();
    },
    /**
     * Opens a new tab's form beside the open tab, as "+" does — Alt+T on the page; while a tab is being named, added,
     * closed or dragged, nothing.
     */
    addTabBeside() {
      if (!busy) addBeside?.();
    },
    /** Drawn again as herdr was told last: what the open tab goes on with comes with the session list and its history. */
    refresh() {
      if (given !== undefined) bar.render(given.layout, given.opened, given.seen);
    },
  };
  return bar;
}

/**
 * A button of the popup of the open tab's buttons: its icon, its name, the key that does the same.
 * @param {{ className: string, glyph: Element, name: string, label: string, title: string, key: string | undefined }} item
 * @returns {HTMLButtonElement}
 */
function tabMenuItem({ className, glyph, name, label, title, key }) {
  const keyShown = key === undefined ? [] : [h('kbd', { className: 'herdr-tab-item-key', text: key })];
  return h('button', { className: `herdr-tab-item ${className}`, title, attrs: { type: 'button', role: 'menuitem', 'aria-label': label } }, [glyph, h('span', { className: 'herdr-tab-item-name', text: name }), ...keyShown]);
}
