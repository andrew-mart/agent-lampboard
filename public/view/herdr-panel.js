// @ts-check
// herdr as herdr itself lays it out: in the sidebar its workspaces, and under them every session of every workspace with
// its agent's status, the latest active first; above the open session or terminal, the tabs of its workspace to switch
// between, the open one to name or close.
import { folderOffers, workspaceNameOf } from '../model/folders.js';
import { withoutOutside } from '../model/folder-filter.js';
import { everyGroup, withGroupHidden } from '../model/group-filter.js';
import { iconColors, iconValue, parseIcon, searchIcons } from '../model/icon-choice.js';
import { iconsAtHand } from '../model/recent-icons.js';
import { workspaceTab } from '../model/recent-tabs.js';
import { groupDroppedBefore, groupedItems, workspaceDropped } from '../model/workspace-groups.js';
import { agentPaneOf, idPrefixOf, placeAmongAll, placeOf, searchLayout, sessionsByActivity, splitIdPrefix, tabName, tabTarget, withIdPrefix, workspacesShown } from '../model/herdr.js';
import { groupLamp, paneLamp } from '../model/lamps.js';
import { isRecord } from '../model/narrow.js';
import { jokeAt, storyAt } from '../model/stories.js';
import { agentMark } from './agent-marks.js';
import { h } from './dom.js';
import { emojiIcon, icon } from './icons.js';
import { restingRobot } from './rest.js';
import { workingRobots } from './robot.js';
import { waverInOwnTime } from './lamp-time.js';
import { workspaceIconOf } from './workspace-icon.js';
import { sessionRowParts } from './session-row.js';
import { lucideIcon, putAllLucideIcons } from './lucide.js';
import { createWorkClock } from './work-clock.js';
import { tintByWorkspace } from './workspace-tint.js';
import { workspaceHue } from '../model/workspace-color.js';
import { allowDragging } from './drag-order.js';
import { labelWithIcon, splitTabIcon, tabIcons, workspaceIcons } from '../model/tab-icon.js';

/**
 * What a new tab can start with, drawn: a terminal by its icon, the agents by their own marks — as in the usage rows.
 * @param {import('../model/herdr.js').TabStart} start
 * @returns {Element}
 */
function startMark(start) {
  return start === 'shell' ? icon('shell') : agentMark(start);
}

/** @type {Readonly<Record<import('../model/lamps.js').Lamp, string>>} */
const lampNames = { working: 'Working', blocked: 'Waiting for you', ready: 'Done — its answer not seen yet', kept: 'Kept lit, to come back to', idle: 'Idle', unknown: 'No agent' };

/**
 * The lamp beside an agent: its robots' story while it works, a robot at rest with a joke once its answer is ready
 * and not seen — its workspace's story and joke: its agents all show them, telling the project — and nothing while
 * it is idle.
 * @param {import('../model/lamps.js').Lamp} lamp
 * @param {number} workspace — its workspace's number
 * @param {number} elapsed — how long it has been at work, for the robots' story to go on from
 * @returns {HTMLElement}
 */
function statusDot(lamp, workspace, elapsed) {
  // an attribute, not a class: .working is the feed's own "Working…" line
  return h('span', { className: 'herdr-status', title: lampNames[lamp], attrs: { 'data-status': lamp } }, sceneOf(lamp, workspace, elapsed));
}

/**
 * What the lamp shows: a drawing, or none — a plain lamp, drawn by its style.
 * @param {import('../model/lamps.js').Lamp} lamp
 * @param {number} workspace
 * @param {number} elapsed
 * @returns {Element[]}
 */
function sceneOf(lamp, workspace, elapsed) {
  switch (lamp) {
    case 'working':
      return [workingRobots(storyAt(workspace), elapsed)];
    case 'ready':
      return [restingRobot(jokeAt(workspace))];
    // kept lit to come back to: a plain green lamp, with robots and with lamps alike, drawn by its style
    case 'kept':
    case 'idle':
    case 'blocked':
    case 'unknown':
      return [];
    default: {
      /** @type {never} */
      const unexpected = lamp;
      throw new Error(`No lamp ${String(unexpected)}`);
    }
  }
}

/**
 * A lamp whose robots go on with their story from when the clock first saw it at work.
 * @param {ReturnType<typeof createWorkClock>} clock
 * @param {string} key — the agent's, the tab's, the workspace's id: how long it has been at work
 * @param {number} workspace — its workspace's number: whose story and joke it shows
 * @param {import('../model/lamps.js').Lamp} lamp
 */
function lampOf(clock, key, workspace, lamp) {
  const dot = statusDot(lamp, workspace, clock.elapsed(key, lamp === 'working'));
  // a lamp at work wavers in its own time, not with the others
  if (lamp === 'working') waverInOwnTime(dot, key);
  return dot;
}

/**
 * A lit microphone takes priority when several calls share a tab or workspace.
 * @param {readonly import('../model/herdr.js').HerdrPane[]} panes
 * @returns {HTMLElement[]}
 */
function voiceLamp(panes) {
  const state = panes.some((pane) => pane.voice === 'live') ? 'live' : panes.some((pane) => pane.voice === 'muted') ? 'muted' : undefined;
  if (state === undefined) return [];
  const title = state === 'live' ? 'Voice mode · microphone on' : 'Voice mode · microphone muted';
  return [h('span', { className: 'voice-lamp', title, attrs: { role: 'img', 'aria-label': title, 'data-voice': state } }, [icon(state === 'live' ? 'mic' : 'micOff')])];
}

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
 * The name a tab was given: none for a tab nobody named — herdr names it by its place among its workspace's tabs, anew
 * as it is moved; the number it was opened with stays.
 * @param {import('../model/herdr.js').HerdrWorkspace} workspace
 * @param {import('../model/herdr.js').HerdrTab} tab
 * @returns {string}
 */
function givenName(workspace, tab) {
  return tab.label === String(workspace.tabs.findIndex((one) => one.id === tab.id) + 1) ? '' : tab.label;
}

/**
 * The button ahead of a tab's name box that puts its session's id ahead of the name — the id on it: pressed, the name
 * goes with the id. Pressing it leaves the box focused, the naming going on.
 * @param {{ prefix: string, pressed: boolean, className: string }} how — pressed: the name had the id ahead of it
 * @returns {{ element: HTMLButtonElement, on: () => boolean }}
 */
function idPrefixToggle({ prefix, pressed, className }) {
  const button = h('button', { className: `herdr-id-prefix ${className}`, text: prefix, title: `The session's id ahead of the name: ${prefix} …`, attrs: { type: 'button', 'aria-pressed': String(pressed) } });
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true')));
  return { element: button, on: () => button.getAttribute('aria-pressed') === 'true' };
}

/** Every emoji to pick an icon from (emoji-picker-element), from the viewer itself (server/app.js: vendor). */
/** How tall the icon picker grows with all it holds: placed where there is room for it. */
const pickerHeight = 480;
const everyEmoji = { picker: new URL('../vendor/emoji-picker/picker.js', import.meta.url).href, data: new URL('../vendor/emoji-picker/data.json', import.meta.url).href };

/**
 * What a tab's or a workspace's icon is picked from: the usual emoji at hand, ✕ for none, and every emoji, found by its
 * name or among its kind, the latest picked first — as md-keeper picks them — loaded the first time it opens; out of the
 * viewer's reach, the ones at hand only. A workspace's icon may be one of Lucide's too — a tab of its own beside the
 * emoji: found by name or by its words, in a colour of the palette, or the workspace's own. It opens from what it is
 * opened by — under it, or over it where there is more room — and is put away by its user.
 * Pressing one at hand moves no focus: a name's box being typed in stays focused.
 * @param {{ icons: readonly string[], lucide: { tags: () => Promise<Readonly<Record<string, readonly string[]>>> } | undefined, onChoose: (icon: string | undefined) => void, onEscape: () => void }} options
 *   — the emoji at hand; Lucide's icons — their words — or none; what an icon picked does — none: no icon — and Escape
 */
function createIconPalette({ icons, lucide, onChoose, onEscape }) {
  const atHand = h('span', { className: 'herdr-icon-at-hand' });
  const every = h('span', { className: 'herdr-icon-every' });
  const lucidePane = h('span', { className: 'herdr-icon-lucide', attrs: { hidden: '' } });
  /** @param {'emoji' | 'icons'} which @param {string} label */
  const tab = (which, label) => h('button', { className: 'herdr-icon-tab', text: label, attrs: { type: 'button', 'data-tab': which, 'aria-pressed': String(which === 'emoji') } });
  const tabs = lucide === undefined ? [] : [tab('emoji', 'Emoji'), tab('icons', 'Icons')];
  const palette = h('span', { className: 'herdr-icon-palette', attrs: { hidden: '' } }, [atHand, ...(tabs.length === 0 ? [] : [h('span', { className: 'herdr-icon-tabs' }, tabs)]), every, lucidePane]);
  atHand.append(
    ...icons.map((emoji) => {
      const made = h('button', { text: emoji, attrs: { type: 'button' } });
      made.addEventListener('click', () => onChoose(emoji));
      return made;
    }),
    (() => {
      const none = iconButton('herdr-icon-none', 'cross', 'No icon');
      none.addEventListener('click', () => onChoose(undefined));
      return none;
    })(),
  );
  /** @type {Promise<void> | undefined} */
  let loadingEmoji;
  const loadEvery = () => {
    loadingEmoji ??= import(everyEmoji.picker).then(
      () => {
        const picker = document.createElement('emoji-picker');
        picker.setAttribute('data-source', everyEmoji.data);
        picker.addEventListener('emoji-click', (event) => {
          const detail = event instanceof window.CustomEvent ? event.detail : undefined;
          if (isRecord(detail) && typeof detail.unicode === 'string') onChoose(detail.unicode);
        });
        every.replaceChildren(picker);
        paint();
      },
      () => undefined, // out of the viewer's reach: the ones at hand only
    );
  };
  /** Lucide's icons, built the first time their tab opens; found by name and words; in the colour picked. */
  /** @type {Promise<void> | undefined} */
  let loadingIcons;
  /** @type {(typeof iconColors)[number] | undefined} */
  let color;
  const loadIcons = () => {
    if (lucide === undefined) return Promise.resolve();
    // the whole set in one file before the grid draws it: else each icon of it would be asked for on its own
    loadingIcons ??= Promise.all([lucide.tags(), putAllLucideIcons()]).then(
      ([tags]) => {
        const search = h('input', { className: 'herdr-icon-search', attrs: { type: 'search', placeholder: 'Search icons — finance, chart…', 'aria-label': 'Search icons', spellcheck: 'false', autocomplete: 'off' } });
        const grid = h('span', { className: 'herdr-icon-grid' });
        const buttons = new Map(
          Object.keys(tags).map((name) => {
            const made = h('button', { title: name, attrs: { type: 'button', 'data-name': name } }, [lucideIcon(name, color)]);
            made.addEventListener('click', () => onChoose(iconValue({ kind: 'lucide', name, color })));
            return [name, made];
          }),
        );
        grid.append(...buttons.values());
        const own = h('button', { className: 'herdr-icon-color own', title: "The workspace's colour", attrs: { type: 'button', 'aria-pressed': 'true' } });
        const swatches = [own, ...iconColors.map((key) => h('button', { className: 'herdr-icon-color', title: key, attrs: { type: 'button', 'data-color': key, 'aria-pressed': 'false' } }))];
        for (const swatch of swatches) {
          swatch.addEventListener('click', () => {
            const key = iconColors.find((one) => one === swatch.getAttribute('data-color'));
            color = key;
            for (const other of swatches) other.setAttribute('aria-pressed', String(other === swatch));
            for (const drawn of grid.querySelectorAll('svg.lucide-icon')) {
              if (key === undefined) drawn.removeAttribute('data-color');
              else drawn.setAttribute('data-color', key);
            }
          });
        }
        // the ones found, the nearest first; the others hidden
        search.addEventListener('input', () => {
          const found = searchIcons(tags, search.value);
          const shown = new Set(found);
          for (const [name, made] of buttons) made.hidden = !shown.has(name);
          grid.append(...found.flatMap((name) => buttons.get(name) ?? []));
        });
        lucidePane.replaceChildren(search, h('span', { className: 'herdr-icon-colors' }, swatches), grid);
      },
      () => undefined, // out of the viewer's reach: no icons of Lucide's
    );
    return loadingIcons;
  };
  for (const made of tabs) {
    made.addEventListener('click', () => {
      const icons = made.getAttribute('data-tab') === 'icons';
      for (const other of tabs) other.setAttribute('aria-pressed', String(other === made));
      every.hidden = icons;
      lucidePane.hidden = !icons;
      if (icons) void loadIcons();
    });
  }
  /** Every emoji in the page's theme: the picker's own colours otherwise follow the system's. */
  const paint = () => {
    const dark = document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    for (const picker of every.children) {
      picker.classList.toggle('dark', dark);
      picker.classList.toggle('light', !dark);
    }
  };
  /**
   * Under what opened it, kept on the screen: fixed — a row that scrolls would cut it off.
   * @param {Element} from
   */
  const place = (from) => {
    const at = from.getBoundingClientRect();
    const width = Math.min(352, window.innerWidth - 16);
    palette.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - width - 8))}px`;
    // under it, or over it when there is more room there than under it for all it holds; as tall as the room
    const below = window.innerHeight - at.bottom - 12;
    const above = at.top - 12;
    const over = below < pickerHeight && above > below;
    palette.style.top = over ? '' : `${at.bottom + 4}px`;
    palette.style.bottom = over ? `${window.innerHeight - at.top + 4}px` : '';
    palette.style.maxHeight = `${Math.max(160, over ? above : below)}px`;
    paint();
  };
  palette.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onEscape();
  });
  atHand.addEventListener('mousedown', (event) => event.preventDefault());
  return {
    element: palette,
    /** @param {Element} from */
    open(from) {
      palette.hidden = false;
      place(from);
      loadEvery();
    },
    close() {
      palette.hidden = true;
    },
    isOpen: () => !palette.hidden,
  };
}

/**
 * The button that picks a tab's or a workspace's icon as it is named — an emoji kept ahead of its name — and the icons
 * it opens under it (createIconPalette). Picking one keeps the name's box focused: pressing there is no click elsewhere,
 * which ends the naming; a search takes the focus — holds tells it, for the naming to go on — and the focus going out of
 * the picker elsewhere ends the naming as the box's would (onLeave).
 * @param {string | undefined} initial — as kept (model/icon-choice.js)
 * @param {HTMLElement} nameBox
 * @param {{ icons: readonly string[], title: string, onLeave: () => void, lucide: { tags: () => Promise<Readonly<Record<string, readonly string[]>>> } | undefined }} options
 *   — the emoji at hand; the button's name; what the focus going elsewhere does; Lucide's icons — their words — or none
 */
function createIconPicker(initial, nameBox, { icons, title, onLeave, lucide }) {
  let icon = initial;
  let picked = false;
  const button = h('button', { className: 'herdr-tab-icon', title, attrs: { type: 'button', 'aria-label': title } });
  const show = () => {
    const shown = icon === undefined ? undefined : parseIcon(icon);
    button.replaceChildren(shown === undefined ? '☺' : shown.kind === 'emoji' ? shown.emoji : lucideIcon(shown.name, shown.color));
    button.classList.toggle('empty', icon === undefined);
  };
  const palette = createIconPalette({
    icons,
    lucide,
    onChoose(next) {
      icon = next;
      picked = true;
      show();
      palette.close();
      nameBox.focus();
    },
    onEscape() {
      palette.close();
      nameBox.focus();
    },
  });
  const element = h('span', { className: 'herdr-icon-picker' }, [button, palette.element]);
  /** @param {EventTarget | null} target */
  const holds = (target) => target instanceof window.Node && element.contains(target);
  button.addEventListener('click', () => {
    if (palette.isOpen()) palette.close();
    else palette.open(button);
    nameBox.focus();
  });
  element.addEventListener('focusout', (event) => {
    if (!holds(event.relatedTarget) && event.relatedTarget !== nameBox) onLeave();
  });
  button.addEventListener('mousedown', (event) => event.preventDefault());
  show();
  return { element, icon: () => icon, picked: () => picked, holds };
}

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

/**
 * A workspace's name without the emoji its user put ahead of it: that is shown as its icon.
 * @param {import('../model/herdr.js').HerdrWorkspace} workspace
 */
function workspaceName(workspace) {
  return splitTabIcon(workspace.label).name;
}

/**
 * A button that is an icon, named on hover and to a screen reader.
 * @param {string} className
 * @param {string} iconName
 * @param {string} name
 * @returns {HTMLButtonElement}
 */
function iconButton(className, iconName, name) {
  return drawnButton(className, icon(iconName), name);
}

/**
 * A button that is a drawing — an icon, a mark — named on hover and to a screen reader.
 * @param {string} className
 * @param {Element} drawing
 * @param {string} name
 * @returns {HTMLButtonElement}
 */
function drawnButton(className, drawing, name) {
  return h('button', { className: `icon-button ${className}`, title: name, attrs: { type: 'button', 'aria-label': name } }, [drawing]);
}

/**
 * @param {string | undefined} target — the page address, none for a tab with nothing to open
 * @param {string} className
 * @param {readonly (Node | string)[]} children
 * @returns {HTMLElement}
 */
function link(target, className, children) {
  return target === undefined ? h('span', { className: `${className} empty` }, children) : h('a', { className, attrs: { href: target } }, children);
}

/**
 * Where a tab dragged off its list may be let go: on another workspace's row in the sidebar — not on its own.
 * @param {{ elementAt: (x: number, y: number) => Element | undefined, layout: () => import('../model/herdr.js').HerdrLayout | undefined, moveToWorkspace: (tabId: string, workspaceId: string) => Promise<import('../model/herdr.js').TabChange>, done: () => void }} parts
 *   — elementAt: what the page shows at a point; layout: herdr's, as drawn last; moveToWorkspace: resolves once the page
 *   shows the change; done: the list drawn again once it is over
 * @returns {import('./drag-order.js').Onto}
 */
function ontoOtherWorkspace({ elementAt, layout, moveToWorkspace, done }) {
  return {
    at: (x, y) => {
      const row = elementAt(x, y)?.closest('.herdr-workspace[data-workspace]');
      return row instanceof window.HTMLElement ? row : undefined;
    },
    takes: (tabId, row) => {
      const own = layout()?.workspaces.find((workspace) => workspace.tabs.some((tab) => tab.id === tabId));
      return row.dataset.workspace === own?.id ? undefined : row.dataset.workspace;
    },
    onDrop: (tabId, workspaceId) => void moveToWorkspace(tabId, workspaceId).then(done),
  };
}

/**
 * @typedef {import('../model/herdr.js').TabChange} TabChange
 * @typedef {{ createWorkspace: (label: string, folder: string, start: import('../model/herdr.js').TabStart, missing: import('../model/herdr.js').MissingFolder) => Promise<import('../model/herdr.js').NewWorkspace>, open: (target: string) => void, folders: () => readonly string[], foldersThere: (folders: readonly string[]) => Promise<readonly string[] | undefined>, foldersOnDisk: (typed: string) => Promise<readonly string[]>, separator: () => import('../model/folders.js').PathSeparator, renameWorkspace: (workspaceId: string, label: string) => Promise<TabChange>, closeWorkspace: (workspaceId: string) => Promise<TabChange>, hideWorkspace: (workspaceId: string) => Promise<TabChange>, showWorkspace: (workspaceId: string) => Promise<TabChange>, setWorkspaceIcon: (workspaceId: string, icon: string | undefined) => Promise<TabChange>, iconTags: () => Promise<Readonly<Record<string, readonly string[]>>>, renameTab: (tabId: string, label: string) => Promise<TabChange>, closeTab: (tabId: string) => Promise<TabChange>, hidePane: (paneId: string) => Promise<TabChange>, showHidden: () => Promise<TabChange>, keptLit: (pane: import('../model/herdr.js').HerdrPane) => boolean, keepLit: (pane: import('../model/herdr.js').HerdrPane) => void, sessionOrder: { value: () => import('../model/herdr.js').SessionOrder, choose: (order: import('../model/herdr.js').SessionOrder) => void }, groupsShown: { value: () => import('../model/group-filter.js').GroupsShown, choose: (shown: import('../model/group-filter.js').GroupsShown) => void }, recentIcons: () => readonly string[], recentTabs: () => readonly import('../model/herdr.js').Opened[], moveToWorkspace: (tabId: string, workspaceId: string) => Promise<TabChange>, moveWorkspace: (workspaceId: string, place: number) => Promise<TabChange>, groupWorkspace: (workspaceId: string, group: string | undefined) => Promise<TabChange>, renameGroup: (name: string, to: string) => Promise<TabChange>, moveGroup: (name: string, before: string | undefined) => Promise<TabChange>, elementAt: (x: number, y: number) => Element | undefined }} SidebarActions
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
 * @typedef {{ atHand: readonly string[], current: string | undefined, setIcon: (icon: string | undefined) => Promise<TabChange>, tags: () => Promise<Readonly<Record<string, readonly string[]>>> }} RowIcon
 *   — a row's icon, picked as it is named: the emoji at hand; the icon now; how one its name cannot hold — Lucide's — is
 *   kept, or taken back; the words Lucide's icons are found by
 * @typedef {{ label: string, icon: RowIcon | undefined, idPrefix: string | undefined, rename: (label: string) => Promise<TabChange>, close: () => Promise<TabChange>, hiding: { way: 'hide' | 'show', change: () => Promise<TabChange>, title: string } | undefined, keep: { lit: () => boolean, toggle: () => void } | undefined, grouping: { now: string | undefined, put: (group: string | undefined) => Promise<TabChange> } | undefined, names: string, closes: string }} RowSubject
 *   — what a row stands for, to name and close: its name now, its icon — none: no icon to pick — how to change it;
 *   hiding: it hidden from the list, or one hidden shown there again — none: it is not hidden from there; keep: its
 *   agent kept lit to come back to — lit: whether it is now — none: a row of no one agent; grouping: the group it is in
 *   now, and how it is put in another — none: it is in no groups, a session; the buttons' titles
 * @typedef {{ label: string, keeps: boolean, icon: string | undefined }} Naming
 *   — a row's name as herdr is to hold it, and whether the viewer keeps an icon for it: which — none: no icon
 */

/**
 * A row's name in herdr and the icon the viewer keeps for it with an icon picked: an emoji goes ahead of the name; one
 * of Lucide's — or none — is kept by the viewer, the name holding no emoji then.
 * @param {string} name — without an emoji ahead of it
 * @param {string | undefined} chosen — as kept (model/icon-choice.js); none: no icon
 * @returns {Naming}
 */
function withIcon(name, chosen) {
  return chosen !== undefined && parseIcon(chosen)?.kind === 'emoji' ? { label: labelWithIcon(chosen, name), keeps: false, icon: undefined } : { label: labelWithIcon(undefined, name), keeps: true, icon: chosen };
}

/**
 * Opens a workspace's or a tab's icons to pick from at what they are opened by, over the page: put away once one is
 * picked, on Escape or on a press elsewhere — a press in them, a search typed, keeps them; the keys go to them, not to
 * the page's Escape that stops Claude.
 * @param {{ from: Element, into: Element, hue: string, icons: readonly string[], lucide: { tags: () => Promise<Readonly<Record<string, readonly string[]>>> } | undefined, onChoose: (icon: string | undefined) => void, onAway: () => void }} options
 *   — into: what holds them; hue: the workspace's, Lucide's icons drawn in it as its row has it; icons: the emoji at
 *   hand; lucide: Lucide's icons — a workspace's, the viewer keeping the one picked — or none: a tab's name holds an
 *   emoji only; onAway: put away, nothing picked
 */
function openIconPalette({ from, into, hue, icons, lucide, onChoose, onAway }) {
  const putAway = () => {
    window.document.removeEventListener('pointerdown', onPress, true);
    palette.element.remove();
  };
  /** @param {Event} press */
  const onPress = (press) => {
    if (press.target instanceof window.Node && palette.element.contains(press.target)) return;
    putAway();
    onAway();
  };
  const palette = createIconPalette({
    icons,
    lucide,
    onChoose(chosen) {
      putAway();
      onChoose(chosen);
    },
    onEscape() {
      putAway();
      onAway();
    },
  });
  palette.element.style.setProperty('--workspace-hue', hue);
  into.append(palette.element);
  window.document.addEventListener('pointerdown', onPress, true);
  palette.open(from);
  palette.element.tabIndex = -1;
  palette.element.focus();
}

/**
 * Names a row: herdr renames it unless its name stays as it is, then the viewer keeps the icon it holds for it.
 * @param {Pick<RowSubject, 'label' | 'rename' | 'icon'>} subject
 * @param {Naming} naming
 * @returns {Promise<TabChange>} — herdr's renaming
 */
async function renameWith(subject, naming) {
  const outcome = naming.label === subject.label ? /** @type {TabChange} */ ({ ok: true }) : await subject.rename(naming.label);
  if (outcome.ok && naming.keeps && subject.icon !== undefined) await subject.icon.setIcon(naming.icon);
  return outcome;
}

/** How many of the folders offered for a new workspace or tab are listed at once: the rest are found by typing. */
const offeredFolders = 8;

/**
 * What a folder's box shows while empty: a folder written as the viewer's computer writes paths.
 * @param {import('../model/folders.js').PathSeparator} separator
 * @returns {string}
 */
function folderExample(separator) {
  return separator === '\\' ? 'Folder: D:\\dev\\app or ~\\app' : 'Folder: /home/me/app or ~/app';
}

/**
 * The folders to pick from for a folder's box, listed under it — a phone shows no list of a box's own: the folders worked
 * in that hold what is typed, read anew each time — the page may learn of more meanwhile — then those on the disk found
 * for it as they come, an answer for what was typed before dropped; none once one of them is in the box. The folders
 * worked in gone from the disk — moved, deleted — as the viewer told when the box was made: none offered until it has
 * told — a list shifting under a finger as they went would have the wrong one tapped — all of them when it could not
 * tell.
 * @param {{ folders: () => readonly string[], foldersThere: (folders: readonly string[]) => Promise<readonly string[] | undefined>, foldersOnDisk: (typed: string) => Promise<readonly string[]>, box: HTMLInputElement, onChange: () => void }} parts
 *   — folders: those worked in; foldersThere: which of them are on the viewer's computer, none: it could not tell;
 *   foldersOnDisk: those on its disk for what is typed; box: the folder's; onChange: the folder in the box typed, or
 *   one picked put there
 * @returns {HTMLElement} — the list, to go under the box
 */
function offerFolders({ folders, foldersThere, foldersOnDisk, box, onChange }) {
  /** @type {readonly string[]} */
  let found = [];
  let asked = 0;
  /** @type {ReadonlySet<string> | undefined} */
  let gone;
  const workedIn = () => {
    const left = gone;
    return left === undefined ? [] : folders().filter((path) => !left.has(path));
  };
  const choices = h('div', { className: 'herdr-new-folders' });
  const narrow = () => {
    choices.replaceChildren(
      ...folderOffers(workedIn(), found, box.value, offeredFolders).map((path) => {
        const button = h('button', { text: path, title: path, attrs: { type: 'button' } });
        button.addEventListener('click', () => {
          box.value = path;
          onChange();
          narrow();
        });
        return button;
      }),
    );
  };
  const lookOnDisk = () => {
    const turn = ++asked;
    void foldersOnDisk(box.value).then((now) => {
      if (turn !== asked) return;
      found = now;
      narrow();
    });
  };
  const known = folders();
  void foldersThere(known).then((there) => {
    gone = new Set(there === undefined ? [] : known.filter((path) => !there.includes(path)));
    narrow();
  });
  narrow();
  box.addEventListener('input', () => {
    onChange();
    narrow();
    lookOnDisk();
  });
  return choices;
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
 */
export function createHerdrSidebar(element, { createWorkspace, open, folders, foldersThere, foldersOnDisk, separator, renameWorkspace, closeWorkspace, hideWorkspace, showWorkspace, setWorkspaceIcon, iconTags, renameTab, closeTab, hidePane, showHidden, keptLit, keepLit, sessionOrder, groupsShown, recentIcons, recentTabs, moveToWorkspace, moveWorkspace, groupWorkspace, renameGroup, moveGroup, elementAt }) {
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
  /** Whether the workspaces hidden from the list are shown at its end, from its button. */
  let hiddenOpen = false;
  const redraw = () => {
    busy = false;
    shown = '';
    if (given !== undefined) sidebar.render(given.layout, given.opened, given.search, given.seen);
  };

  /**
   * The row's name — its text part — turns into a box holding it; Enter names it, Escape or a click elsewhere leaves it.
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
    const picker = rowIcon === undefined ? undefined : createIconPicker(rowIcon.current, box, { icons: rowIcon.atHand, title: 'Icon of the workspace', onLeave: () => leave(), lucide: { tags: rowIcon.tags } });
    /** @returns {Naming} — the name typed, with the icon picked — or the one it had while none is */
    const typed = () => {
      if (prefix !== undefined && idToggle !== undefined) {
        const typedName = splitTabIcon(box.value);
        return { label: labelWithIcon(typedName.icon, idToggle.on() ? withIdPrefix(prefix, typedName.name) : typedName.name), keeps: false, icon: undefined };
      }
      if (picker === undefined) return { label: box.value, keeps: false, icon: undefined };
      return picker.picked() ? withIcon(box.value, picker.icon()) : { label: labelWithIcon(named.icon, box.value), keeps: false, icon: undefined };
    };
    let sending = false;
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        redraw();
        return;
      }
      if (event.key !== 'Enter' || sending) return;
      event.preventDefault();
      const naming = typed();
      if (box.value.trim() === '' || (naming.label === subject.label && !naming.keeps)) return redraw(); // nothing new: the name stays
      sending = true;
      box.disabled = true;
      void renameWith(subject, naming).then((outcome) => {
        sending = false;
        if (outcome.ok) return redraw();
        box.disabled = false;
        box.classList.add('failed');
        box.title = 'herdr did not rename it.';
        box.focus();
      });
    });
    // clicking elsewhere leaves the name as it was; into the icon picker, the naming goes on
    const leave = () => {
      if (busy && !sending && box.isConnected) redraw();
    };
    box.addEventListener('blur', (event) => {
      if (!(picker?.holds(event.relatedTarget) ?? false) && event.relatedTarget !== idToggle?.element) leave();
    });
    text.replaceWith(...(picker === undefined ? [] : [picker.element]), ...(idToggle === undefined ? [] : [idToggle.element]), box);
    dressed.querySelector('.herdr-row-actions')?.remove();
    box.focus();
    box.select();
  };

  /**
   * The row's buttons give way to the question whether to close what it stands for: ✓ closes — the title tells what
   * that stops — ✕ keeps it.
   * @param {HTMLElement} actions
   * @param {RowSubject} subject
   */
  const startClosing = (actions, subject) => {
    busy = true;
    const yes = iconButton('herdr-row-confirm-close', 'check', subject.closes);
    const no = iconButton('herdr-row-confirm-cancel', 'cross', 'Keep it');
    const failed = h('span', { className: 'herdr-row-failed', attrs: { hidden: '' } });
    no.addEventListener('click', redraw);
    yes.addEventListener('click', () => {
      yes.disabled = true;
      void subject.close().then((outcome) => {
        if (outcome.ok) return redraw();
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
   * A press elsewhere or Escape puts them away.
   * @param {HTMLElement} dressed
   * @param {NonNullable<RowSubject['grouping']>} grouping
   */
  const startGrouping = (dressed, { now, put }) => {
    busy = true;
    const leave = () => {
      window.document.removeEventListener('pointerdown', onPress, true);
      redraw();
    };
    /** @param {Event} press */
    const onPress = (press) => {
      if (!(press.target instanceof window.Node && pick.contains(press.target))) leave();
    };
    const failed = h('div', { className: 'herdr-row-failed', text: 'The group stayed as it was.', attrs: { hidden: '' } });
    /** @param {string | undefined} group */
    const choose = (group) => {
      failed.hidden = true;
      void put(group).then((outcome) => {
        if (outcome.ok) leave();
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
    pick.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      // not the page's Escape, which stops Claude
      event.preventDefault();
      event.stopPropagation();
      leave();
    });
    dressed.after(pick);
    window.document.addEventListener('pointerdown', onPress, true);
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
      let sending = false;
      box.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          redraw();
        }
        if (event.key !== 'Enter' || sending) return;
        event.preventDefault();
        if (box.value.trim() === '' || box.value === name) return redraw();
        sending = true;
        void renameGroup(name, box.value).then((outcome) => {
          sending = false;
          if (outcome.ok) redraw();
          else box.classList.add('failed');
        });
      });
      box.addEventListener('blur', () => {
        if (!sending && box.isConnected) redraw();
      });
      head.replaceWith(box);
      box.focus();
      box.select();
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
        if (on === null && !busy) redraw();
      });
      naming.addEventListener('click', () => {
        const text = dressed.querySelector(textSelector);
        if (text !== null) startNaming(dressed, text, subject);
      });
      closing.addEventListener('click', () => startClosing(actions, subject));
      groupButton?.addEventListener('click', () => {
        if (!busy && grouping !== undefined) startGrouping(dressed, grouping);
      });
      hiding?.addEventListener('click', () => {
        hiding.disabled = true;
        void hide?.change().then(redraw);
      });
      keeping?.addEventListener('click', () => {
        keep?.toggle();
        redraw();
      });
      row.replaceWith(dressed);
    });
  };
  /**
   * A click on the open row's icon — a second click, the first opened it, as for its buttons — opens the icons to pick
   * from under it, no naming first: the one picked is the row's at once. The lists stay as they are meanwhile; Escape or
   * a press elsewhere puts the icons away. A click on the icon of a row not open opens the row.
   * @param {HTMLElement} row
   * @param {RowSubject} subject
   */
  const offerIcon = (row, subject) => {
    const shown = row.querySelector(':scope > .workspace-icon');
    const rowIcon = subject.icon;
    if (shown === null || rowIcon === undefined) return;
    shown.addEventListener('click', (event) => {
      if (!row.classList.contains('selected')) return;
      event.preventDefault();
      event.stopPropagation();
      if (busy) return;
      busy = true;
      openIconPalette({
        from: shown,
        into: element,
        hue: row.style.getPropertyValue('--workspace-hue'),
        icons: rowIcon.atHand,
        lucide: { tags: rowIcon.tags },
        onChoose: (chosen) => void renameWith(subject, withIcon(splitTabIcon(subject.label).name, chosen)).then(redraw),
        onAway: redraw,
      });
    });
  };
  const slot = h('div', { className: 'herdr-workspace-slot' });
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
  const newButton = h('button', { className: 'icon-button herdr-workspace-new', title: 'New herdr workspace', attrs: { type: 'button', 'aria-label': 'New workspace' } }, [icon('plus')]);
  const showButton = () => {
    slot.replaceChildren();
    slot.hidden = true;
    newButton.setAttribute('aria-expanded', 'false');
  };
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
    /** @type {import('../model/herdr.js').TabStart} */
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
    /** @param {import('../model/herdr.js').TabStart} start @param {import('../model/herdr.js').MissingFolder} missing */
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
        showButton();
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
    /** @param {string} className @param {string} label @param {import('../model/herdr.js').TabStart} start */
    const choice = (className, label, start) => {
      const button = drawnButton(className, startMark(start), label);
      button.addEventListener('click', () => void submit(start, 'refuse'));
      return button;
    };
    const cancel = iconButton('herdr-new-cancel', 'cross', 'Cancel (Esc)');
    cancel.addEventListener('click', showButton);
    // the folder first: the name follows it
    const form = h('div', { className: 'herdr-new-workspace' }, [folder, choices, name, h('div', { className: 'herdr-new-actions' }, [choice('herdr-new-shell', 'Terminal', 'shell'), choice('herdr-new-claude', 'Claude Code (Enter)', 'claude'), ...(given?.layout.claudeGpt === true ? [choice('herdr-new-gpt', 'Claude GPT', 'claude-gpt')] : []), choice('herdr-new-codex', 'Codex', 'codex'), ...(given?.layout.agy === true ? [choice('herdr-new-agy', 'Antigravity CLI', 'agy')] : []), cancel]), error, create]);
    // Enter starts Claude Code there, Escape leaves the form
    form.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') showButton();
      else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) void submit('claude', 'refuse');
    });
    slot.replaceChildren(form);
    slot.hidden = false;
    newButton.setAttribute('aria-expanded', 'true');
    folder.focus();
  };
  newButton.addEventListener('click', () => (slot.hidden ? startForm() : showButton()));
  showButton();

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

/**
 * @typedef {{ keptLit: (pane: import('../model/herdr.js').HerdrPane) => boolean, keepLit: (pane: import('../model/herdr.js').HerdrPane) => void, rename: (tabId: string, label: string) => Promise<import('../model/herdr.js').TabChange>, close: (tabId: string) => Promise<import('../model/herdr.js').TabChange>, setLamps: (tabId: string, lamps: 'on' | 'off') => Promise<import('../model/herdr.js').TabChange>, move: (tabId: string, place: number) => Promise<import('../model/herdr.js').TabChange>, open: (target: string) => void, create: (besideTab: string, start: import('../model/herdr.js').TabStart, label: string | undefined, folder: string | undefined) => Promise<import('../model/herdr.js').NewTab>, duplicate: (tabId: string) => Promise<import('../model/herdr.js').NewTab>, renameWorkspace: (workspaceId: string, label: string) => Promise<TabChange>, setWorkspaceIcon: (workspaceId: string, icon: string | undefined) => Promise<TabChange>, iconTags: () => Promise<Readonly<Record<string, readonly string[]>>>, corner: HTMLElement, recentIcons: () => readonly string[], moveToWorkspace: (tabId: string, workspaceId: string) => Promise<TabChange>, elementAt: (x: number, y: number) => Element | undefined, folders: () => readonly string[], foldersThere: (folders: readonly string[]) => Promise<readonly string[] | undefined>, foldersOnDisk: (typed: string) => Promise<readonly string[]>, separator: () => import('../model/folders.js').PathSeparator }} TabActions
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
 * The tabs of the open session's or terminal's herdr workspace, above it. A second click on the open tab shows its
 * buttons: its agent's lamp can be kept lit to come back to, all its lamps turned off, its icon picked at once, it can
 * be named — a tab nobody named goes by its number — duplicated, a new tab opened beside it, as "+" opens one, and it can be closed, which
 * stops what runs in it, so closing asks first; the page then stays in the
 * workspace, on the tab after the closed one, or before it when it was the last. "+" opens a tab beside the open one —
 * a terminal, or Claude Code — and the page goes to it.
 * @param {TabActions} actions
 */
export function createTabBar({ keptLit, keepLit, rename, close, setLamps, move, open, create, duplicate, renameWorkspace, setWorkspaceIcon, iconTags, corner, recentIcons, moveToWorkspace, elementAt, folders, foldersThere, foldersOnDisk, separator }) {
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
  /** The open tab whose buttons are shown: they are out of the way until it is clicked again. */
  /** @type {string | undefined} */
  let buttonsOf;
  /** Names the open tab as drawn last, as its ✎ does; none while no tab is open. */
  /** @type {(() => void) | undefined} */
  let nameOpen;
  /** Opens a new tab's form beside the open tab as drawn last, as "+" does; none while no tab is open. */
  /** @type {(() => void) | undefined} */
  let addBeside;
  /** The open tab as drawn last — its chip — and the popup of its buttons. */
  /** @type {{ tabId: string, chip: HTMLElement, popup: HTMLElement } | undefined} */
  let buttonsPopup;

  /** The popup put under its tab — in the bar, not in the strip, which would cut it off — as the strip is scrolled. */
  const placeButtons = () => {
    if (buttonsPopup === undefined || buttonsPopup.popup.hidden) return;
    const barAt = element.getBoundingClientRect();
    const chipAt = buttonsPopup.chip.getBoundingClientRect();
    buttonsPopup.popup.style.left = `${Math.max(0, Math.min(chipAt.left - barAt.left, barAt.width - buttonsPopup.popup.offsetWidth))}px`;
  };
  /** A press away from the popup puts it away — not while a question or a form in it is open: they end themselves. */
  const onPressAway = (/** @type {Event} */ press) => {
    if (busy || buttonsPopup === undefined) return;
    if (press.target instanceof window.Node && (buttonsPopup.popup.contains(press.target) || buttonsPopup.chip.contains(press.target))) return;
    showButtons(undefined);
  };
  /** Escape puts the popup away and goes no further: not to the page's, which stops Claude. */
  const onEscape = (/** @type {KeyboardEvent} */ event) => {
    if (event.key !== 'Escape' || busy || !element.isConnected) return;
    event.preventDefault();
    event.stopPropagation();
    showButtons(undefined);
  };
  /**
   * The open tab's buttons shown in their popup, or put away.
   * @param {string | undefined} tabId — the open tab's, or none
   */
  const showButtons = (tabId) => {
    buttonsOf = tabId;
    if (buttonsPopup !== undefined) buttonsPopup.popup.hidden = buttonsOf !== buttonsPopup.tabId;
    placeButtons();
    if (buttonsOf === undefined) {
      window.document.removeEventListener('pointerdown', onPressAway, true);
      window.document.removeEventListener('keydown', onEscape, true);
    } else {
      window.document.addEventListener('pointerdown', onPressAway, true);
      window.document.addEventListener('keydown', onEscape, true);
    }
  };
  strip.addEventListener('scroll', placeButtons);

  /** The bar drawn again as herdr has it now, a question or a form in it ended: the popup still open if it was. */
  const backToButtons = () => {
    busy = false;
    shown = '';
    if (given !== undefined) bar.render(given.layout, given.opened, given.seen);
  };
  const finish = () => {
    showButtons(undefined);
    backToButtons();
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
        into: window.document.body,
        hue: String(workspaceHue(workspace.label)),
        icons: subject.icon.atHand,
        lucide: { tags: subject.icon.tags },
        onChoose: (chosen) => void renameWith(subject, withIcon(splitTabIcon(workspace.label).name, chosen)).then(finish),
        onAway: finish,
      });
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
   * @param {HTMLElement} actions
   * @param {import('../model/herdr.js').HerdrTab} tab
   */
  const turnLamps = (button, actions, tab) => {
    button.disabled = true;
    void setLamps(tab.id, tab.lamps === 'off' ? 'on' : 'off').then((outcome) => {
      button.disabled = false;
      actions.querySelector('.herdr-tab-lamps-failed')?.remove();
      if (!outcome.ok) actions.append(h('span', { className: 'herdr-tab-lamps-failed', text: 'Its lamps stayed as they were.' }));
    });
  };

  /**
   * The tab's popup gives its buttons' place to a box with its name, under the tab, which stays shown.
   * @param {HTMLElement} actions — the popup of the tab's buttons
   * @param {import('../model/herdr.js').HerdrTab} tab
   * @param {string} given — the name it was given, none for a tab nobody named
   */
  const startNaming = (actions, tab, given) => {
    busy = true;
    const box = h('input', { className: 'herdr-tab-name', attrs: { type: 'text', maxlength: '60', placeholder: 'Tab name', 'aria-label': `Name of tab ${tab.label}` } });
    const named = splitTabIcon(given);
    // its session's id ahead of its name or not
    const prefix = idPrefixOf(tab);
    const split = prefix === undefined ? { prefixed: false, name: named.name } : splitIdPrefix(named.name, prefix);
    box.value = split.name;
    const idToggle = prefix === undefined ? undefined : idPrefixToggle({ prefix, pressed: split.prefixed, className: 'herdr-tab-id-prefix' });
    const picker = createIconPicker(named.icon, box, { icons: iconsAtHand(recentIcons(), tabIcons), title: 'Icon of the tab', onLeave: () => leave(), lucide: undefined });
    let sending = false;
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish();
        return;
      }
      if (event.key !== 'Enter' || sending) return;
      event.preventDefault();
      const label = labelWithIcon(picker.icon(), prefix !== undefined && idToggle?.on() === true ? withIdPrefix(prefix, box.value) : box.value);
      if (label === '') return finish();
      sending = true;
      box.disabled = true;
      void rename(tab.id, label).then((outcome) => {
        sending = false;
        if (outcome.ok) return finish();
        box.disabled = false;
        box.classList.add('failed');
        box.title = 'herdr did not rename the tab.';
        box.focus();
      });
    });
    // clicking elsewhere leaves the name as it was; into the icon picker, the naming goes on
    const leave = () => {
      if (busy && !sending && box.isConnected) finish();
    };
    box.addEventListener('blur', (event) => {
      if (!picker.holds(event.relatedTarget) && event.relatedTarget !== idToggle?.element) leave();
    });
    actions.replaceChildren(h('div', { className: 'herdr-tab-naming' }, [picker.element, ...(idToggle === undefined ? [] : [idToggle.element]), box]));
    showButtons(tab.id);
    box.focus();
    box.select();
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
    // the tab kept: the Close item back in its place, the menu still open
    const keep = () => {
      backToButtons();
      const again = element.querySelector('.herdr-tab-close');
      if (again instanceof window.HTMLElement) again.focus();
    };
    no.addEventListener('click', keep);
    yes.addEventListener('click', () => {
      yes.disabled = true;
      void close(tab.id).then((outcome) => {
        if (outcome.ok) {
          const target = neighbour === undefined ? undefined : tabTarget(neighbour);
          finish();
          if (target !== undefined) open(target);
          return;
        }
        yes.disabled = false;
        question.classList.add('failed');
        question.textContent = 'herdr did not close the tab.';
      });
    });
    const asking = h('div', { className: 'herdr-tab-item herdr-tab-closing', attrs: { role: 'alertdialog', 'aria-label': 'Close the tab' } }, [icon('cross'), question, yes, no]);
    // Escape keeps the tab and goes no further: not to the page's, which stops Claude
    asking.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      keep();
    });
    item.replaceWith(asking);
    placeButtons();
    yes.focus();
  };

  /**
   * herdr opens the tab's copy — the session in it forked — and the page goes to it; a copy not opened is told beside
   * the tab's buttons.
   * @param {HTMLButtonElement} button
   * @param {HTMLElement} actions
   * @param {import('../model/herdr.js').HerdrTab} tab
   */
  const startDuplicating = (button, actions, tab) => {
    busy = true;
    button.disabled = true;
    void duplicate(tab.id).then((outcome) => {
      if (outcome.ok) {
        finish();
        open(outcome.target);
        return;
      }
      busy = false;
      button.disabled = false;
      actions.querySelector('.herdr-tab-duplicate-failed')?.remove();
      actions.append(h('span', { className: 'herdr-tab-duplicate-failed', text: 'herdr did not open a copy.' }));
    });
  };

  /**
   * The tab's icon picked from its buttons, no naming first: the icons open under it — the emoji only, which its name in
   * herdr holds — the one picked goes ahead of the tab's name, the name kept, ✕ takes it off; one herdr does not take is
   * told beside the buttons.
   * @param {HTMLButtonElement} button
   * @param {HTMLElement} actions
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @param {import('../model/herdr.js').HerdrTab} tab
   */
  const startPickingIcon = (button, actions, workspace, tab) => {
    busy = true;
    const named = givenName(workspace, tab);
    openIconPalette({
      from: button,
      into: window.document.body,
      hue: String(workspaceHue(workspace.label)),
      icons: iconsAtHand(recentIcons(), tabIcons),
      lucide: undefined,
      onChoose: (chosen) => {
        const label = labelWithIcon(chosen, splitTabIcon(named).name);
        // nothing to name the tab by, or the name it has already: nothing to send
        if (label === '' || label === named) return finish();
        void rename(tab.id, label).then((outcome) => {
          if (outcome.ok) return finish();
          busy = false;
          actions.querySelector('.herdr-tab-icon-failed')?.remove();
          actions.append(h('span', { className: 'herdr-tab-icon-failed', text: 'herdr did not change the icon.' }));
        });
      },
      onAway: finish,
    });
  };

  /**
   * The box of the folder a new tab opens in, over the page under its button, the folders to pick from under it (as for a
   * new workspace): put away on a press elsewhere, the folder in it kept, or on Escape, what was typed dropped; Enter
   * keeps it and starts Claude Code there, as it does from the name's box. Its keys are its own, not the page's — whose
   * Escape stops Claude.
   * @param {HTMLElement} from — its button
   * @param {string} shown — the folder in the box as it opens
   * @param {{ onKept: (typed: string) => void, onDropped: () => void, onEnter: () => void }} told
   * @returns {{ holder: HTMLElement, keep: () => void, drop: () => void }} — put away, what is in it kept or not
   */
  const openTabFolder = (from, shown, { onKept, onDropped, onEnter }) => {
    const box = h('input', { className: 'herdr-tab-folder-box', attrs: { type: 'text', placeholder: folderExample(separator()), spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Folder of the new tab' } });
    box.value = shown;
    const holder = h('div', { className: 'herdr-tab-folder' }, [box, offerFolders({ folders, foldersThere, foldersOnDisk, box, onChange: () => undefined })]);
    const drop = () => {
      window.document.removeEventListener('pointerdown', onPress, true);
      holder.remove();
    };
    const keep = () => {
      drop();
      onKept(box.value);
    };
    /** @param {Event} press */
    const onPress = (press) => {
      // its own button puts it away itself
      if (press.target instanceof window.Node && (holder.contains(press.target) || from.contains(press.target))) return;
      keep();
    };
    box.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        drop();
        onDropped();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        keep();
        onEnter();
      }
    });
    const at = from.getBoundingClientRect();
    const width = Math.min(420, window.innerWidth - 16);
    holder.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - width - 8))}px`;
    holder.style.top = `${at.bottom + 4}px`;
    holder.style.maxHeight = `${Math.max(160, window.innerHeight - at.bottom - 16)}px`;
    window.document.body.append(holder);
    window.document.addEventListener('pointerdown', onPress, true);
    box.focus();
    box.select();
    return { holder, keep, drop };
  };

  /**
   * The strip's "+", Alt+T and New tab beside all open the form below the selected tab.
   * @param {import('../model/herdr.js').HerdrTab} beside — the open tab
   */
  const startAdding = (beside) => {
    if (busy || buttonsPopup === undefined) return;
    busy = true;
    const message = h('span', { className: 'herdr-tab-new-failed', attrs: { hidden: '' } });
    const name = h('input', { className: 'herdr-tab-name herdr-tab-new-name', attrs: { type: 'text', maxlength: '60', placeholder: 'New tab name', 'aria-label': 'Name of the new tab' } });
    // Focus can move to the folder box or icon picker without cancelling the form.
    const picker = createIconPicker(undefined, name, { icons: iconsAtHand(recentIcons(), tabIcons), title: 'Icon of the tab', onLeave: () => undefined, lucide: undefined });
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
    /** @type {{ holder: HTMLElement, keep: () => void, drop: () => void } | undefined} */
    let folderBox;
    folderButton.addEventListener('click', () => {
      if (folderBox !== undefined) return folderBox.keep();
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
    // The folder popup is mounted under the document body, outside the tab menu.
    const popup = buttonsPopup.popup;
    const onClickAway = (/** @type {MouseEvent} */ event) => {
      if (cancel.disabled || !(event.target instanceof window.Node)) return;
      if (popup.contains(event.target) || folderBox?.holder.contains(event.target)) return;
      leave();
    };
    const leave = () => {
      window.document.removeEventListener('click', onClickAway, true);
      folderBox?.drop();
      finish();
    };
    /** @param {import('../model/herdr.js').TabStart} start */
    const add = (start) => {
      // a start pressed with the folder's box open takes the folder in it
      folderBox?.keep();
      for (const button of choices.querySelectorAll('button')) button.disabled = true;
      const label = labelWithIcon(picker.icon(), name.value.replace(/\s+/g, ' '));
      const asked = folder;
      void create(beside.id, start, label === '' ? undefined : label, asked).then((outcome) => {
        if (outcome.ok) {
          leave();
          open(outcome.target);
          return;
        }
        for (const button of choices.querySelectorAll('button')) button.disabled = false;
        message.hidden = false;
        message.textContent = outcome.error === 'no-folder' ? `No folder ${asked ?? ''}` : 'herdr did not open a tab.';
      });
    };
    /** @param {import('../model/herdr.js').TabStart} start @param {string} text @param {string} className */
    const choice = (start, text, className) => {
      const made = drawnButton(className, startMark(start), text);
      made.addEventListener('click', () => add(start));
      return made;
    };
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        leave();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        add('claude');
      }
    });
    const cancel = iconButton('herdr-tab-new-cancel', 'cross', 'Cancel (Esc)');
    cancel.addEventListener('click', leave);
    const choices = h('span', { className: 'herdr-tab-confirm' }, [picker.element, name, folderButton, choice('shell', 'Terminal', 'herdr-tab-new-shell'), choice('claude', 'Claude Code (Enter)', 'herdr-tab-new-claude'), ...(given?.layout.claudeGpt === true ? [choice('claude-gpt', 'Claude GPT', 'herdr-tab-new-gpt')] : []), choice('codex', 'Codex', 'herdr-tab-new-codex'), ...(given?.layout.agy === true ? [choice('agy', 'Antigravity CLI', 'herdr-tab-new-agy')] : []), cancel, message]);
    popup.replaceChildren(choices);
    showButtons(beside.id);
    window.document.addEventListener('click', onClickAway, true);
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
      if (place === undefined || buttonsOf !== place.tab.id) showButtons(undefined);
      buttonsPopup = undefined;
      if (place === undefined) {
        element.replaceChildren();
        return;
      }
      /** The popup of the open tab's buttons, out of the strip. @type {HTMLElement[]} */
      const popups = [];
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
        const actions = h('div', { className: 'herdr-tab-actions', attrs: { role: 'menu', 'aria-label': 'This tab' } }, [...(agent === undefined ? [] : [keepButton(agent)]), turningLamps, picking, naming, duplicating, addingHere, closing]);
        actions.hidden = buttonsOf !== tab.id;
        buttonsPopup = { tabId: tab.id, chip, popup: actions };
        popups.push(actions);
        // the open tab is open already: a click on it shows or hides its buttons
        chip.addEventListener('click', (event) => {
          event.preventDefault();
          if (!busy) showButtons(buttonsOf === tab.id ? undefined : tab.id);
        });
        nameOpen = () => startNaming(actions, tab, givenName(place.workspace, tab));
        turningLamps.addEventListener('click', () => turnLamps(turningLamps, actions, tab));
        naming.addEventListener('click', nameOpen);
        picking.addEventListener('click', () => startPickingIcon(picking, actions, place.workspace, tab));
        duplicating.addEventListener('click', () => startDuplicating(duplicating, actions, tab));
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
      element.replaceChildren(...popups, strip, corner);
      element.querySelector('.herdr-chip.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      placeButtons();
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
