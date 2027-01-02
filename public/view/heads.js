// @ts-check
// What stands over a session and over a terminal: which buttons there are, what each does and which fold on a phone, and the
// rows at the end of the details. The head itself is drawn by session-header.js. A head follows the lists and herdr by itself
// until it is let go of.
import { agentToKeepLit, placeOf } from '../model/herdr.js';
import { folderOf, nameOf, terminalName } from '../model/opened.js';
import { createContinueButton } from './continue-button.js';
import { h } from './dom.js';
import { iconButton } from './icon-button.js';
import { relabelTables } from './markdown.js';
import { createNameRow } from './name-row.js';
import { recall, remember } from './remembered.js';
import { createRestartRow } from './restart-row.js';
import { createPaneHeader, createSessionHeader } from './session-header.js';
import { sideButtons } from './side-buttons.js';
import { createSystemRow } from './system-meters.js';
import { branchOf, changesOf, projectAt } from './viewer-files.js';

/** @typedef {import('../model/herdr.js').Opened} Opened */

/**
 * What the buttons lead to.
 * @typedef {object} HeadParts
 * @property {Pick<import('./page-state.js').PageState, 'now' | 'watch'>} state
 * @property {Pick<import('./herdr-catch-up.js').HerdrCatchUp, 'carryOut' | 'toggleKept' | 'archiveSide' | 'nameAnew'>} herdr
 * @property {Pick<import('./settings.js').Settings, 'controls' | 'rareControls'>} settings — of the view
 * @property {Pick<import('./computer.js').Computer, 'folderButtons' | 'powerButtons'>} computer — the viewer's
 * @property {Pick<import('./file-panel.js').FilePanel, 'showProject' | 'showChanges' | 'showHistory'>} panel — the side panel
 * @property {import('./file-panel.js').ShownList} history — the conversations of herdr's tabs, for the panel
 * @property {(name: import('./drawers.js').Drawer) => void} toggleDrawer
 * @property {Pick<import('./page-address.js').PageAddress, 'go' | 'willLead'>} address — the page's
 */

/**
 * The session shown, as far as its head has to do with it.
 * @typedef {object} HeadedSession
 * @property {Pick<import('./feed-column.js').Feed, 'scroller' | 'agent'> & { view: Pick<import('./session-view.js').MountedSession, 'keepPlace'> }} feed
 * @property {(command: string) => Promise<boolean>} typeCommand — a command typed into its terminal, whether that took it
 * @property {readonly HTMLButtonElement[]} openers — buttons of the session's box used rarely, for the view menu
 * @property {(() => void) | undefined} openHarness — what its context consists of and what it works with, into the side panel
 */

/**
 * @param {HeadParts} parts
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createHeads({ state, herdr, settings, computer, panel, history, toggleDrawer, address }, overlays) {
  /** Shown only on a narrow screen (style.css). @param {import('./drawers.js').Drawer} name @param {string} iconName @param {string} label */
  const drawerButton = (name, iconName, label) => {
    const button = onPress(iconButton('drawer-button', iconName, label), () => toggleDrawer(name));
    button.dataset.drawer = name;
    return button;
  };

  /**
   * The buttons over what is open, a session or a terminal. From the conversation outward: what the side panel shows of it, its
   * tab, its branch, its project; then where it runs and its folder lies, opened outside the page. Those used less on a phone
   * fold into the view menu there, for the title to have room.
   * @param {Opened} opened
   * @param {() => string | undefined} folder — as it is by the press: /cd moves a session's
   * @param {{ first?: readonly HTMLElement[], openers?: readonly HTMLButtonElement[] }} [own] - a session's own
   */
  const buttonsOver = (opened, folder, { first = [], openers = [] } = {}) => {
    const conversations = onPress(iconButton('head-history', 'history', "The tab's conversations, and the tabs closed"), () => panel.showHistory(history));
    const changes = onPress(iconButton('head-changes', 'branch', "The branch's changes"), () => panel.showChanges(changesOf(opened)));
    const files = onPress(iconButton('head-files', 'folder', "The project's files"), () => {
      const root = folder();
      if (root !== undefined) panel.showProject(projectAt(root));
    });
    const toTab = onPress(iconButton('head-herdr-tab', 'shell', opened.kind === 'session' ? "Open the session's tab in herdr" : 'Open the tab in herdr'), () => {
      const place = placeOf(state.now().lit, opened);
      if (place !== undefined) void herdr.carryOut('focusTab', { tab: place.tab.id });
    });
    const keepLit = onPress(iconButton('head-keep-lit', 'later', 'Keep its lamp lit, to come back to later — again to let it go out (Ctrl+Q)'), () => {
      const agent = agentToKeepLit(state.now().lit, opened);
      if (agent !== undefined) herdr.toggleKept(agent);
    });
    const { inVsCode, inFileManager } = computer.folderButtons(folder);
    return {
      parts: {
        leading: drawerButton('sessions', 'menu', 'Sessions'),
        navigation: [group([...first, conversations, changes, files]), group([toTab, keepLit, inFileManager])],
        folds: [conversations, changes, toTab, inFileManager].map(labelled),
        tools: settings.controls(),
        rare: [...settings.rareControls(), computer.powerButtons()],
        rareOpeners: [inVsCode, ...openers].map(labelled),
      },
      letGo: state.watch(['lit'], ({ lit }) => {
        toTab.hidden = placeOf(lit, opened) === undefined;
        const agent = agentToKeepLit(lit, opened);
        keepLit.hidden = agent === undefined;
        keepLit.setAttribute('aria-pressed', String(agent?.kept === true));
      }),
    };
  };
  /** How busy the viewer's computer is, on a phone: the tabs' row there has no room for it. */
  const systemRow = () => createSystemRow(window, overlays);

  return {
    /**
     * @param {string} id
     * @param {HeadedSession} session
     */
    overSession(id, { feed, typeCommand, openers, openHarness }) {
      /** @type {Opened} */
      const opened = { kind: 'session', id };
      const folder = () => folderOf(opened, state.now());
      const told = () => ({ title: nameOf(opened, state.now()), cwd: folder() });
      // a Codex thread's side conversation open beside it, a side conversation's thread
      const sides = sideButtons(id, {
        address,
        archive: herdr.archiveSide,
        titleOf: (session) => nameOf({ kind: 'session', id: session }, state.now()),
      });
      const restart = createRestartRow(id, { carryOut: herdr.carryOut, willLead: address.willLead });
      const name = createNameRow(id, { nameAnew: herdr.nameAnew });
      const system = systemRow();
      // the context among the facts leads there too, but a narrow column has no room for it
      const harness = openHarness === undefined ? [] : [onPress(iconButton('head-harness', 'gauge', 'Harness: context, rules, skills, MCP, hooks'), openHarness)];
      const buttons = buttonsOver(opened, folder, { first: [drawerButton('outline', 'list', 'Outline')], openers: [...harness, ...openers] });
      const header = createSessionHeader({
        sessionId: id,
        agent: feed.agent,
        place: told(),
        currentBranch: (patience) => branchOf(opened, patience),
        ...buttons.parts,
        chips: sides.chips,
        details: [name.row, tablesRow(id, feed), restart.row, system.row],
        typeCommand,
        openHarness,
      }, overlays);
      const watches = [
        buttons.letGo,
        state.watch(['sessions', 'layout'], ({ sessions, layout }) => {
          header.showPlace(told());
          sides.show(layout, sessions.find((session) => session.id === id)?.side);
        }),
        // the history tells which launcher it runs in, for the restart in the other
        state.watch(['layout', 'history'], ({ layout, history: ran }) => restart.show(layout, { isThroughGpt: ran[id]?.claudeGpt === true })),
        state.watch(['layout'], ({ layout }) => header.showRunning(layout)),
        state.watch(['names'], ({ names }) => name.show(names)),
        // run in a folder of no repository, it may work in others all the same
        state.watch(['workTrees'], ({ workTrees }) => header.element.classList.toggle('works-elsewhere', workTrees.some(({ isOwn }) => !isOwn))),
      ];
      return {
        element: header.element,
        onMeta: header.onMeta,
        onStatus: header.onStatus,
        dispose() {
          for (const letGo of watches) letGo();
          header.dispose();
          system.dispose();
        },
      };
    },

    /** @param {string} paneId */
    overTerminal(paneId) {
      /** @type {Opened} */
      const opened = { kind: 'pane', id: paneId };
      const folder = () => folderOf(opened, state.now());
      const told = () => {
        const { layout } = state.now();
        const pane = placeOf(layout, opened)?.pane;
        return { title: terminalName(paneId, layout), folder: folder(), status: pane?.agent === undefined ? /** @type {const} */ ('unknown') : pane.status };
      };
      // a tab with nothing running in it offers to go on with its conversation, under the terminal's name
      const going = createContinueButton(opened, (tab) => herdr.carryOut('continueTab', { tab }));
      const system = systemRow();
      const buttons = buttonsOver(opened, folder);
      const header = createPaneHeader({
        paneId,
        ...told(),
        currentBranch: (patience) => branchOf(opened, patience),
        ...buttons.parts,
        details: [system.row],
        going: going.element,
      }, overlays);
      const watches = [buttons.letGo, state.watch(['layout'], () => header.update(told())), state.watch(['layout', 'history', 'sessions'], going.show)];
      return {
        element: header.element,
        dispose() {
          for (const letGo of watches) letGo();
          header.dispose();
          system.dispose();
        },
      };
    },
  };
}

/** @template {HTMLButtonElement} Button @param {Button} button @param {() => void} act @returns {Button} */
function onPress(button, act) {
  button.addEventListener('click', act);
  return button;
}

/** Buttons that belong together: a thin line parts them from the group before (style.css). @param {readonly HTMLElement[]} buttons */
function group(buttons) {
  return h('span', { className: 'head-group' }, buttons);
}

/** With the words of what it does beside its icon, shown once it is in the view menu (style.css). @param {HTMLButtonElement} button */
function labelled(button) {
  button.append(h('span', { className: 'head-tool-label', text: button.title }));
  return button;
}

/** How a session shows its tables: as the viewer-wide setting says, fitted to the width, or wide. */
const tablesChoices = /** @type {const} */ ([['default', 'As everywhere'], ['fit', 'Fit the width'], ['wide', 'Wide']]);

/**
 * The row of the details that sets how this session shows its tables; a table's own button still overrides it. The browser
 * keeps the choice by the session, and the page's root has it for the styles.
 * @param {string} sessionId
 * @param {HeadedSession['feed']} feed
 */
function tablesRow(sessionId, { scroller, view }) {
  const key = `viewer.tables.${sessionId}`;
  const segments = tablesChoices.map(([choice, label]) => ({ choice, button: h('button', { className: 'segment', text: label, attrs: { type: 'button' } }) }));
  const apply = () => {
    const kept = recall(key);
    const chosen = tablesChoices.some(([choice]) => choice === kept) ? kept : 'default';
    if (chosen === 'default') delete document.documentElement.dataset.sessionTables;
    else document.documentElement.dataset.sessionTables = chosen;
    // the session's own tables: those of sessions kept out of sight are labelled as they are shown
    relabelTables(scroller);
    for (const { choice, button } of segments) button.setAttribute('aria-pressed', String(choice === chosen));
  };
  for (const { choice, button } of segments) onPress(button, () => {
    remember(key, choice);
    view.keepPlace(apply);
  });
  apply();
  const buttons = h('span', { className: 'segments', attrs: { role: 'group', 'aria-label': 'Tables in this session' } }, segments.map(({ button }) => button));
  return h('div', { className: 'head-detail' }, [h('dt', { text: 'Tables' }), h('dd', {}, [buttons])]);
}
