// @ts-check
// The tabs of the workspace of what the page shows, above it, to switch between; the open one to name, to close, and more.
import { agentPaneOf, placeAmongAll, placeOf, tabTarget, workspaceName } from '../model/herdr.js';
import { whyNotDone } from '../model/herdr-commands.js';
import { groupLamp } from '../model/lamps.js';
import { tabName, tabNaming } from '../model/tab-name.js';
import { workspaceHue } from '../model/workspace-color.js';
import { askToClose } from './ask-to-close.js';
import { h, link } from './dom.js';
import { ontoOtherWorkspace } from './drag-onto-workspace.js';
import { allowDragging } from './drag-order.js';
import { keepTitle, lampOf, voiceLamp } from './herdr-lamps.js';
import { askName, idToggle, pickWorkspaceIcon } from './herdr-naming.js';
import { createIconPicker, forTab, openIconPalette } from './icon-picker.js';
import { emojiIcon, icon } from './icons.js';
import { createNewTabForm } from './new-tab-form.js';
import { alongBar } from './placing.js';
import { showAge } from './tab-age.js';
import { createWorkClock } from './work-clock.js';
import { workspaceIconOf } from './workspace-icon.js';

/**
 * @typedef {object} TabBarParts
 * @property {import('../model/herdr-commands.js').CarryOut} carryOut — resolves once the page shows the change
 * @property {import('./herdr-catch-up.js').HerdrCatchUp['nameAnew']} nameAnew — another name made up for the session in a tab, and for the tab
 * @property {Pick<import('./page-address.js').PageAddress, 'go' | 'willLead'>} address — the page's
 * @property {import('./folder-offers.js').Folders} folders
 * @property {(pane: import('../model/herdr.js').HerdrPane) => void} toggleKept — its agent's lamp is kept lit to come back to, or
 *   let go out
 * @property {HTMLElement} corner — what stands at the bar's right end, after the tabs: how busy the computer is
 */

/**
 * What the bar is drawn from (page-state.js).
 * @typedef {Pick<import('./page-state.js').PageNow, 'lit' | 'opened' | 'seen' | 'names' | 'lastOpened'>} TabBarNow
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
 * buttons: its agent's lamp can be kept lit to come back to, all its lamps turned off, its icon picked at once; it can be
 * named, given to a plugin of herdr's that has something to do on a tab, duplicated, a new tab opened beside it, as "+" opens one, and closed, which stops what runs in it, so closing asks
 * first: the page then stays in the workspace, on the tab after the closed one, or before it when it was the last. The page
 * goes to a new tab, and to a copy.
 * @param {TabBarParts} parts
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createTabBar({ carryOut, nameAnew, address, folders, toggleKept, corner }, overlays) {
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
  /** What the bar was given last: shown once naming or closing is over. @type {TabBarNow | undefined} */
  let given;
  /** The icons put on tabs and workspaces last, as herdr's layout tells them. */
  const recentIcons = () => given?.lit.recentIcons ?? [];
  /**
   * While the open tab is being named or closed the bar stays as it is: a look at herdr every few seconds would undo the typing.
   * So it does while herdr is at what was asked for here, and nothing else is started meanwhile: it would be gone once herdr has
   * answered.
   */
  let busy = false;
  /** The open tab as drawn last. */
  /** @type {{ chip: HTMLElement, workspace: import('../model/herdr.js').HerdrWorkspace, tab: import('../model/herdr.js').HerdrTab } | undefined} */
  let openTab;
  /** The others as drawn last. @type {readonly { chip: HTMLElement, tab: import('../model/herdr.js').HerdrTab }[]} */
  let otherTabs = [];
  /** Each of them as pale as it was opened long ago. @param {TabBarNow} now */
  const showAges = ({ lastOpened }) => {
    for (const { chip, tab } of otherTabs) showAge(chip, lastOpened.get(tab.id), tabContent(tab));
  };
  /**
   * What opens under the open tab once it is clicked again: its buttons, or in their place its name's box or a new tab's
   * form. It stands in the bar, not in the strip, which would cut it off.
   */
  const popup = h('div', { className: 'herdr-tab-actions', attrs: { role: 'menu', 'aria-label': 'This tab', hidden: '' } });
  /**
   * The popup opened under the open tab, or told where the tab is now, and what else has changed.
   * @param {Pick<import('./overlays.js').Opening, 'closesOn' | 'onClose'>} [how]
   */
  const openPopup = (how = {}) => overlays.open(popup, { ...how, ...(openTab && alongBar(openTab.chip, 0)), of: openTab?.tab.id, openerAnew: () => openTab?.chip });

  /**
   * Said under the open tab's buttons that one of them came to nothing, while they are still those it was pressed among.
   * @param {HTMLElement} button
   * @param {string} words
   */
  const tellFailed = (button, words) => {
    if (!popup.contains(button)) return;
    popup.querySelector('.herdr-tab-failed')?.remove();
    popup.append(h('span', { className: 'herdr-tab-failed', text: words }));
  };

  /** Drawn as herdr was told last. */
  const drawAgain = () => {
    if (given !== undefined) bar.show(given);
  };
  /**
   * The bar follows herdr again: drawn anew only for what changed meanwhile. What was pressed as something closed may be in
   * it, and has its click first: the bar drawn anew has it no more.
   * @param {import('./overlays.js').ClosedBy} [by]
   */
  const goOn = (by) => {
    busy = false;
    if (by === 'press') window.setTimeout(drawAgain);
    else drawAgain();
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
  /**
   * Waits for herdr to do what was asked for in the open tab's menu, which stays to tell when it did not. The page gone to
   * another tab, the bar follows it, and what comes changes nothing there.
   * @template Outcome
   * @param {Promise<Outcome>} asked
   * @param {(outcome: Outcome) => void} onAnswer
   */
  const waitInMenu = (asked, onAnswer) => {
    let isTabLeft = false;
    const menu = openPopup({
      onClose: (by) => {
        if (by !== 'page') return;
        isTabLeft = true;
        goOn();
      },
    });
    void menu.keepOpen(asked).then((outcome) => {
      if (isTabLeft) return;
      onAnswer(outcome);
      // open still, it tells what came of that until herdr has news
      if (!menu.isOpen()) drawAgain();
    });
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
    onDrop: (tab, place) => void carryOut('moveTab', { tab, place: placeAmongAll(tabsDrawn.shown, tabsDrawn.all, place) }).then(finish),
    onCancel: finish,
    onto: ontoOtherWorkspace({ carryOut, open: address.go, given: () => given, done: finish }),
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
      pickWorkspaceIcon(button, workspace, { carryOut, recentIcons: recentIcons(), of: openTab?.tab.id, onDone: finish, onAway: goOn }, overlays);
    });
    return [button];
  };

  /**
   * The open tab's agent's lamp kept lit to come back to later — as the session's row in the sidebar keeps it — or,
   * pressed while lit, let go out. It tells so by itself: held, the bar is not drawn anew with it.
   * @param {import('../model/herdr.js').HerdrPane} pane — the tab's agent's
   * @returns {HTMLButtonElement}
   */
  const keepButton = (pane) => {
    let isLit = pane.kept === true;
    const name = h('span', { className: 'herdr-tab-item-name' });
    const button = h('button', { className: 'herdr-tab-item herdr-tab-keep', attrs: { type: 'button', role: 'menuitem' } }, [icon('later'), name, h('kbd', { className: 'herdr-tab-item-key', text: 'Ctrl+Q' })]);
    const show = () => {
      button.title = keepTitle(isLit);
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', String(isLit));
      name.textContent = isLit ? 'Let its lamp go out' : 'Keep its lamp lit';
    };
    show();
    button.addEventListener('click', () => {
      toggleKept(pane);
      isLit = !isLit;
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
    void carryOut('setTabLamps', { tab: tab.id, lamps: tab.lamps === 'off' ? 'on' : 'off' }).then((outcome) => {
      button.disabled = false;
      if (!outcome.ok) tellFailed(button, whyNotDone(outcome, 'Its lamps stayed as they were.'));
    });
  };

  /**
   * The tab's popup gives its buttons' place to a box with its name, under the tab, which stays shown.
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @param {import('../model/herdr.js').HerdrTab} tab
   */
  const startNaming = (workspace, tab) => {
    if (busy) return;
    busy = true;
    const naming = tabNaming(workspace, tab);
    const box = h('input', { className: 'herdr-tab-name', attrs: { type: 'text', maxlength: '60', placeholder: 'Tab name', 'aria-label': `Name of tab ${tab.label}` } });
    box.value = naming.now.words;
    const picker = createIconPicker(naming.now.icon, box, forTab(recentIcons()), overlays);
    const id = idToggle(naming, 'herdr-tab-id-prefix');
    popup.replaceChildren(h('div', { className: 'herdr-tab-naming' }, [picker.element, ...id.elements, box]));
    askName(box, {
      within: openPopup({ closesOn: 'click', onClose: redraw }),
      send: () => {
        const label = naming.labelFor({ icon: picker.icon(), hasId: id.isOn(), words: box.value });
        return label === undefined ? undefined : carryOut('renameTab', { tab: tab.id, label });
      },
      refused: 'herdr did not rename the tab.',
    });
  };

  /**
   * The Close item gives way to the question whether to close the tab, right in the menu, its other items staying.
   * @param {HTMLElement} item — the Close item of the tab's popup
   * @param {import('../model/herdr.js').HerdrTab} tab
   * @param {readonly import('../model/herdr.js').HerdrTab[]} tabs — the tabs in the bar: the page goes to the one beside it
   */
  const startClosing = (item, tab, tabs) => {
    if (busy) return;
    busy = true;
    const at = tabs.findIndex((known) => known.id === tab.id);
    const neighbour = tabs[at + 1] ?? tabs[at - 1];
    // the item asks in its own row: Close — the title tells what that stops — or Keep
    const yes = h('button', { className: 'herdr-tab-confirm-close', text: 'Close', title: 'Close the tab: what runs in it stops', attrs: { type: 'button' } });
    const no = h('button', { className: 'herdr-tab-confirm-cancel', text: 'Keep', title: 'Keep the tab (Esc)', attrs: { type: 'button' } });
    const question = h('span', { className: 'herdr-tab-item-name', text: 'Close this tab?' });
    const asking = h('div', { className: 'herdr-tab-item herdr-tab-closing', attrs: { role: 'alertdialog', 'aria-label': 'Close the tab' } }, [icon('cross'), question, yes, no]);
    askToClose({
      // the tab kept, the Close item is back in its place, the menu still open
      within: overlays.open(asking, { insteadOf: item, closesOn: 'click', onClose: goOn, openerAnew: () => popup.querySelector('.herdr-tab-close') }),
      yes,
      no,
      close: async () => {
        const target = neighbour === undefined ? undefined : tabTarget(neighbour);
        const lead = address.willLead();
        const outcome = await carryOut('closeTab', { tab: tab.id });
        if (outcome.ok && target !== undefined) lead(target);
        return outcome;
      },
      onRefused: (outcome) => {
        question.classList.add('failed');
        question.textContent = whyNotDone(outcome, 'herdr did not close the tab.');
      },
    });
    yes.focus();
  };

  /**
   * herdr opens the tab's copy — the session in it forked — and the page goes to it; a copy not opened is told beside
   * the tab's buttons.
   * @param {HTMLButtonElement} button
   * @param {import('../model/herdr.js').HerdrTab} tab
   */
  const startDuplicating = (button, tab) => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    const lead = address.willLead();
    const duplicate = async () => {
      const outcome = await carryOut('duplicateTab', { tab: tab.id });
      if (outcome.ok) lead(outcome.target);
      return outcome;
    };
    waitInMenu(duplicate(), (outcome) => {
      if (outcome.ok) return finish();
      busy = false;
      button.disabled = false;
      tellFailed(button, whyNotDone(outcome, 'herdr did not open a copy.'));
    });
  };

  /**
   * Something is done on the tab that may take seconds — by a plugin of herdr's, by the viewer's model: its button tells that it is
   * under way. Not done, it is told beside the tab's buttons why, in the words of whoever did not do it when there are any.
   * @param {HTMLButtonElement} button
   * @param {string} title — the button's
   * @param {() => Promise<import('../model/herdr-commands.js').TabActed>} act
   */
  const startAction = (button, title, act) => {
    if (busy) return;
    busy = true;
    const name = button.querySelector('.herdr-tab-item-name') ?? button;
    button.disabled = true;
    name.textContent = `${title}…`;
    waitInMenu(act(), (outcome) => {
      if (outcome.ok) return finish();
      busy = false;
      button.disabled = false;
      name.textContent = title;
      tellFailed(button, whyNotDone(outcome, outcome.why ?? `${title}: it was not done.`));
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
    if (busy) return;
    busy = true;
    const naming = tabNaming(workspace, tab);
    openIconPalette(forTab(recentIcons()), {
      from: button,
      hue: String(workspaceHue(workspace.label)),
      onChoose: (chosen) => {
        const label = naming.labelFor({ ...naming.now, icon: chosen });
        if (label === undefined) return finish();
        waitInMenu(carryOut('renameTab', { tab: tab.id, label }), (outcome) => {
          if (outcome.ok) return finish();
          busy = false;
          tellFailed(button, whyNotDone(outcome, 'herdr did not change the icon.'));
        });
      },
      onAway: goOn,
    }, overlays);
  };

  /**
   * The strip's "+", Alt+T and New tab beside all open the form below the selected tab.
   * @param {import('../model/herdr.js').HerdrTab} beside — the open tab
   */
  const startAdding = (beside) => {
    if (busy || openTab === undefined) return;
    busy = true;
    const within = openPopup({ closesOn: 'click', onClose: redraw });
    const form = createNewTabForm({ within, beside, installed: given?.lit ?? {}, carryOut, folders, recentIcons: recentIcons(), willLead: address.willLead }, overlays);
    popup.replaceChildren(form.element);
    // in its place anew: the form is not as wide as the buttons were
    openPopup();
    form.focus();
  };

  /**
   * The buttons of the open tab, for the popup.
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @param {import('../model/herdr.js').HerdrTab} tab
   * @param {readonly import('../model/herdr.js').HerdrTab[]} inBar — the tabs in the bar
   * @returns {HTMLButtonElement[]}
   */
  const buttonsOf = (workspace, tab, inBar) => {
    const isUnlit = tab.lamps === 'off';
    const lampsTitle = isUnlit
      ? 'Turn its lamps and its chime on again'
      : 'Turn all its lamps off, whatever its agent does: out here, in the lists and for its workspace, and no chime as it finishes, until turned on again';
    const tabIcon = tabNaming(workspace, tab).now.icon;
    // its agent kept lit to come back to — none for a tab with no agent in it, or with its lamps off
    const agent = isUnlit ? undefined : agentPaneOf(tab);
    // the session that another name can be made up by
    const named = given?.names.isOffered === true ? agentPaneOf(tab)?.session : undefined;
    return [
      ...(agent === undefined ? [] : [keepButton(agent)]),
      menuItem({
        className: 'herdr-tab-lamps',
        glyph: icon(isUnlit ? 'lamp' : 'lamp-off'),
        name: isUnlit ? 'Turn its lamps on' : 'Turn its lamps off',
        label: lampsTitle,
        onPress: (item) => turnLamps(item, tab),
      }),
      menuItem({
        className: tabIcon === undefined ? 'herdr-tab-icon-pick empty' : 'herdr-tab-icon-pick',
        glyph: tabIcon === undefined ? icon('smile') : emojiIcon(tabIcon),
        name: 'Icon',
        label: 'Icon of this tab',
        onPress: (item) => startPickingIcon(item, workspace, tab),
      }),
      menuItem({
        className: 'herdr-tab-rename',
        glyph: icon('edit'),
        name: 'Rename',
        label: 'Name this tab',
        title: 'Name this tab (F2)',
        key: 'F2',
        onPress: () => startNaming(workspace, tab),
      }),
      ...(named === undefined ? [] : [menuItem({
        className: 'herdr-tab-name-anew',
        glyph: icon('wand'),
        name: 'Regenerate name',
        label: 'Regenerate name',
        title: 'Give this tab another name, by what is done in it of late',
        onPress: (item) => startAction(item, 'Regenerate name', () => nameAnew(named)),
      })]),
      ...(given?.lit.tabActions ?? []).map((what) => menuItem({
        className: 'herdr-tab-plugin',
        glyph: icon('wand'),
        name: what.title,
        label: what.title,
        title: `${what.title}: ${what.plugin}, a plugin of herdr's`,
        onPress: (item) => startAction(item, what.title, () => carryOut('runTabAction', { tab: tab.id, plugin: what.plugin, action: what.action })),
      })),
      menuItem({
        className: 'herdr-tab-duplicate',
        glyph: icon('duplicate'),
        name: 'Duplicate',
        label: 'Duplicate this tab',
        title: 'Duplicate this tab: its session forked into a new one',
        onPress: (item) => startDuplicating(item, tab),
      }),
      menuItem({
        className: 'herdr-tab-add',
        glyph: icon('plus'),
        name: 'New tab beside',
        label: 'New tab beside this one',
        title: 'New tab beside this one (Alt+T)',
        key: 'Alt+T',
        onPress: () => startAdding(tab),
      }),
      menuItem({
        className: 'herdr-tab-close',
        glyph: icon('cross'),
        name: 'Close',
        label: 'Close this tab',
        title: 'Close this tab: what runs in it stops, once confirmed',
        onPress: (item) => startClosing(item, tab, inBar),
      }),
    ];
  };

  /**
   * @param {import('../model/herdr.js').HerdrWorkspace} workspace
   * @param {import('../model/herdr.js').HerdrTab} tab
   * @param {import('../model/lamps.js').SeenPanes} seen
   */
  const chipOf = (workspace, tab, seen) => {
    const lamp = lampOf(clock, tab.id, workspace.number, groupLamp(tab.status, tab.panes, seen));
    const chip = link(tabTarget(tab), 'herdr-chip', [lamp, h('span', { text: tabName(workspace, tab) }), ...voiceLamp(tab.panes)]);
    chip.title = tabContent(tab);
    chip.dataset.tab = tab.id;
    chip.draggable = false;
    return chip;
  };

  const bar = {
    element,
    /** Drawn anew only for what is another. @param {TabBarNow} now */
    show(now) {
      given = now;
      if (busy) return;
      const { lit, opened, seen } = now;
      const place = opened === undefined ? undefined : placeOf(lit, opened);
      const look = JSON.stringify([place?.workspace, place?.tab.id, [...seen], lit.tabActions, now.names.isOffered]);
      if (look === shown) return showAges(now);
      shown = look;
      element.hidden = place === undefined;
      // gone to another tab, its buttons are not this one's
      if (openTab?.tab.id !== place?.tab.id) overlays.close(popup);
      openTab = undefined;
      otherTabs = [];
      if (place === undefined) return element.replaceChildren();
      const { workspace, tab: openedTab } = place;
      // narrowed to a folder, its tabs and the open one, wherever it is
      const inBar = workspace.tabs.filter((tab) => tab.outside !== true || tab.id === openedTab.id);
      tabsDrawn = { shown: inBar.map((tab) => tab.id), all: workspace.tabs.map((tab) => tab.id) };
      const openChip = chipOf(workspace, openedTab, seen);
      openChip.classList.add('selected');
      // it is open already: a click on it shows its buttons, or puts away what is open under it
      openChip.addEventListener('click', (event) => {
        event.preventDefault();
        if (!popup.hidden) overlays.close(popup);
        else if (!busy) openPopup();
      });
      openTab = { chip: openChip, workspace, tab: openedTab };
      otherTabs = inBar.filter((tab) => tab.id !== openedTab.id).map((tab) => ({ chip: chipOf(workspace, tab, seen), tab }));
      showAges(now);
      popup.replaceChildren(...buttonsOf(workspace, openedTab, inBar));
      const adding = h('button', { className: 'icon-button herdr-tab-new', title: 'New tab beside this one (Alt+T)', attrs: { type: 'button', 'aria-label': 'New tab' } }, [icon('plus')]);
      adding.addEventListener('click', () => startAdding(openedTab));
      strip.replaceChildren(
        h('span', { className: 'herdr-chip-workspace' }, [...workspaceIconButton(workspace), workspaceName(workspace)]),
        ...inBar.map((tab) => otherTabs.find((other) => other.tab === tab)?.chip ?? openChip),
        adding,
      );
      // the popup stands over the page under its tab wherever it is put: ahead of the strip, the corner left at the end
      element.replaceChildren(popup, strip, corner);
      openChip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (!popup.hidden) openPopup();
    },
    /** Names the open tab, as its ✎ does — F2 on the page; while a tab is being named, closed or dragged, nothing. */
    nameOpenTab() {
      if (openTab !== undefined) startNaming(openTab.workspace, openTab.tab);
    },
    /**
     * Opens a new tab's form beside the open tab, as "+" does — Alt+T on the page; while a tab is being named, added,
     * closed or dragged, nothing.
     */
    addTabBeside() {
      if (openTab !== undefined) startAdding(openTab.tab);
    },
  };
  return bar;
}

/**
 * A button of the popup of the open tab's buttons.
 * @param {object} item
 * @param {string} item.className
 * @param {Element} item.glyph
 * @param {string} item.name - as it is shown
 * @param {string} item.label - as it is told to a screen reader, and on hover unless there is a title
 * @param {string} [item.title]
 * @param {string} [item.key] - on the keyboard, does the same
 * @param {(button: HTMLButtonElement) => void} item.onPress
 * @returns {HTMLButtonElement}
 */
function menuItem({ className, glyph, name, label, title = label, key, onPress }) {
  const shown = [glyph, h('span', { className: 'herdr-tab-item-name', text: name })];
  if (key !== undefined) shown.push(h('kbd', { className: 'herdr-tab-item-key', text: key }));
  const button = h('button', { className: `herdr-tab-item ${className}`, title, attrs: { type: 'button', role: 'menuitem', 'aria-label': label } }, shown);
  button.addEventListener('click', () => onPress(button));
  return button;
}
