// @ts-check
// What herdr shows, as the page gets it from /api/herdr (server/herdr-view.js): workspaces, their tabs, the panes in
// them — and in a pane with Claude Code, its session.
import { parseIcon } from './icon-choice.js';
import { paneLamp } from './lamps.js';
import { isRecord, text } from './narrow.js';
import { paneAddress, sessionAddress } from './page-address.js';
import { splitTabIcon } from './tab-icon.js';

/**
 * @typedef {'idle' | 'working' | 'blocked' | 'done' | 'unknown'} AgentStatus
 * @typedef {'live' | 'muted'} VoiceState
 * @typedef {{ cols: number, rows: number }} PaneSize
 * @typedef {{ id: string, agent: string | undefined, status: AgentStatus, title: string | undefined, session: string | undefined, folder?: string, size: PaneSize | undefined, activity: number | undefined, completedAt?: number, hidden?: true, kept?: true, voice?: VoiceState, lamps?: 'off', side?: string }} HerdrPane
 *   side: Codex's side conversation open beside its thread (/btw), a session of its own
 *   agent: the coding agent herdr recognized there (claude, codex, …); session: the Claude Code session it runs;
 *   completedAt: the time of Codex's finished reply, independent of the pane's sort order.
 *   voice: this page's connected microphone state, independent of the agent status.
 *   folder: the pane's own folder in a split tab; the first pane's folder is on the tab.
 *   size: its terminal's, in columns and rows; activity: when its agent changed state last, in herdr's count — the
 *   larger, the more recent; hidden: its user hid it from the sidebar's list while idle, its agent not changed state
 *   since; kept: kept lit to come back to (lamps.js: keptLit), the page's own mark — herdr has none; lamps: those of its
 *   tab turned off, as the page marks it to draw (lamps.js: withTabLampsOff)
 * @typedef {{ id: string, number: number, label: string, status: AgentStatus, folder?: string, lamps?: 'off', outside?: true, panes: readonly HerdrPane[] }} HerdrTab
 *   folder: the one its first pane is in, as herdr tells it; lamps: its user turned its lamps off (server/viewer-state.js);
 *   outside: open outside the folder the lists are narrowed to, the page's own mark (folder-filter.js: markOutside)
 * @typedef {{ id: string, number: number, label: string, icon?: string | undefined, status: AgentStatus, activeTab: string | undefined, hidden?: true, group?: string, groupHidden?: true, tabs: readonly HerdrTab[] }} HerdrWorkspace
 *   icon: the emoji it is marked with (server/workspace-icons.js); hidden: its user hid it from the sidebar's list, to
 *   keep it open out of the way (server/viewer-state.js); group: the name of the group it is listed in
 *   (workspace-groups.js), none: in no group; groupHidden: of a group the lists leave out now, the page's own mark
 *   (group-filter.js: markHiddenGroups)
 * @typedef {{ herdr: boolean, claudeGpt?: true, agy?: true, restartEnv?: readonly string[], recentIcons?: readonly string[], groups?: readonly string[], tabActions?: readonly TabAction[], workspaces: readonly HerdrWorkspace[] }} HerdrLayout — herdr: whether it answers;
 *   agy: a new tab may start Antigravity CLI — it has run on the viewer's computer; restartEnv: the variables a session
 *   restarted from the page starts with, each NAME=VALUE, none when there are none; recentIcons: the icons put on tabs
 *   and workspaces last, the latest first (model/recent-icons.js), none before any; groups: the workspaces' groups by
 *   name, in their order, none before any; tabActions: what herdr's plugins have to be done on a tab, none when nothing
 * @typedef {{ plugin: string, action: string, title: string }} TabAction — by their ids in herdr (server/plugin-actions.js)
 * @typedef {'lamps' | 'activity'} SessionOrder — the sessions with their lamp lit first, or by the latest change alone
 * @typedef {{ kind: 'session', id: string } | { kind: 'pane', id: string }} Opened — what the page shows: a session's
 *   feed, or a pane's terminal
 */

/** What was typed on the page, on one line: a name as the viewer keeps it, a side question as an agent takes it. @param {string} text */
export function onOneLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * A workspace's name without the emoji its user put ahead of it: that is shown as its icon.
 * @param {HerdrWorkspace} workspace
 */
export function workspaceName(workspace) {
  return splitTabIcon(workspace.label).name;
}

/** The page address a pane opens: the feed of the session in it, or else its terminal — a shell, nvim. @param {HerdrPane} pane */
export function paneTarget({ id, session }) {
  return session === undefined ? paneAddress(id) : sessionAddress(session);
}

/**
 * The page address a tab opens: that of the pane with a session, where it is split, else of its first one.
 * @param {HerdrTab} tab
 * @returns {string | undefined} — none for a tab without panes
 */
export function tabTarget(tab) {
  const opened = tab.panes.find((pane) => pane.session !== undefined) ?? tab.panes[0];
  return opened && paneTarget(opened);
}

/**
 * The pane of a tab whose agent the tab stands for — its lamp kept lit from the tab: the one with a session, as the tab
 * opens it, else the first with an agent.
 * @param {HerdrTab} tab
 * @returns {HerdrPane | undefined} — none for a tab with no agent in it, a terminal
 */
export function agentPaneOf(tab) {
  return tab.panes.find((pane) => pane.agent !== undefined && pane.session !== undefined) ?? tab.panes.find((pane) => pane.agent !== undefined);
}

/**
 * @param {HerdrLayout} layout
 * @returns {HerdrPane[]} — of every tab of every workspace
 */
function panesOf(layout) {
  return layout.workspaces.flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes));
}

/**
 * Where herdr has what the page shows: the pane, its tab, its workspace.
 * @param {HerdrLayout} layout
 * @param {Opened} opened
 * @returns {{ workspace: HerdrWorkspace, tab: HerdrTab, pane: HerdrPane } | undefined} — none: it is in no pane
 */
export function placeOf(layout, opened) {
  for (const workspace of layout.workspaces) {
    for (const tab of workspace.tabs) {
      const pane = tab.panes.find((one) => (opened.kind === 'session' ? one.session : one.id) === opened.id);
      if (pane !== undefined) return { workspace, tab, pane };
    }
  }
  return undefined;
}

/**
 * The agent of what the page shows whose lamp can be kept lit to come back to: a plain shell has none, nor has a tab with its
 * lamps turned off. A session in two tabs may have one in the other.
 * @param {HerdrLayout} layout
 * @param {Opened} opened
 * @returns {HerdrPane | undefined}
 */
export function agentToKeepLit(layout, opened) {
  const workspaces = layout.workspaces.map((workspace) => ({ ...workspace, tabs: workspace.tabs.filter((tab) => tab.lamps !== 'off') }));
  const pane = placeOf({ ...layout, workspaces }, opened)?.pane;
  return opened.kind === 'pane' && pane?.agent === undefined ? undefined : pane;
}

/**
 * Before its first message a session only has the working folder of its terminal.
 * @param {HerdrLayout} layout
 * @param {Opened} opened — a session, or a terminal itself
 * @returns {string | undefined} — none for what is in no pane
 */
export function terminalFolder(layout, opened) {
  const place = placeOf(layout, opened);
  if (place === undefined) return undefined;
  const { tab, pane } = place;
  // the first pane's is told as its tab's
  return pane === tab.panes[0] ? tab.folder : pane.folder;
}

/**
 * The workspaces and tabs the search finds, ignoring case: a workspace whose name matches keeps all its tabs, another one
 * only the tabs whose name or terminal title match, or whose session's id starts with it.
 * @param {readonly HerdrWorkspace[]} workspaces
 * @param {string} search
 * @returns {HerdrWorkspace[]}
 */
export function searchLayout(workspaces, search) {
  const wanted = search.trim().toLowerCase();
  if (wanted === '') return [...workspaces];
  const matches = (/** @type {string | undefined} */ value) => value !== undefined && value.toLowerCase().includes(wanted);
  return workspaces.flatMap((workspace) => {
    if (matches(workspace.label)) return [workspace];
    const tabs = workspace.tabs.filter((tab) => matches(tab.label) || tab.panes.some((pane) => matches(pane.title) || sessionIdStarts(pane, wanted)));
    return tabs.length === 0 ? [] : [{ ...workspace, tabs }];
  });
}

/**
 * Whether the session running in a pane has an id starting with what is searched — as a tab nobody named shows it.
 * @param {HerdrPane} pane
 * @param {string} wanted — the search, trimmed and in lower case
 */
function sessionIdStarts(pane, wanted) {
  return pane.session !== undefined && pane.session.toLowerCase().startsWith(wanted);
}

/**
 * @param {unknown} json — the /api/herdr reply
 * @returns {HerdrLayout} — what does not fit the contract is left out
 */
export function parseHerdrLayout(json) {
  if (!isRecord(json) || json.herdr !== true || !Array.isArray(json.workspaces)) return { herdr: false, workspaces: [] };
  const restartEnv = Array.isArray(json.restartEnv) ? json.restartEnv.filter((variable) => typeof variable === 'string') : [];
  const recentIcons = Array.isArray(json.recentIcons) ? json.recentIcons.filter((icon) => typeof icon === 'string' && parseIcon(icon) !== undefined) : [];
  const groups = Array.isArray(json.groups) ? json.groups.filter((name) => typeof name === 'string') : [];
  const tabActions = Array.isArray(json.tabActions) ? json.tabActions.filter(isRecord).flatMap(parseTabAction) : [];
  /** @type {{ agy?: true }} */
  const agy = json.agy === true ? { agy: true } : {};
  return { herdr: true, ...(json.claudeGpt === true ? { claudeGpt: /** @type {const} */ (true) } : {}), ...agy, ...(restartEnv.length === 0 ? {} : { restartEnv }), ...(recentIcons.length === 0 ? {} : { recentIcons }), ...(groups.length === 0 ? {} : { groups }), ...(tabActions.length === 0 ? {} : { tabActions }), workspaces: json.workspaces.filter(isRecord).flatMap((raw) => parseWorkspace(raw, groups)) };
}

/** @param {Record<string, unknown>} raw @returns {TabAction[]} — none when it does not fit the contract */
function parseTabAction({ plugin, action, title }) {
  return typeof plugin === 'string' && typeof action === 'string' && typeof title === 'string' ? [{ plugin, action, title }] : [];
}

const statuses = /** @type {const} */ (['idle', 'working', 'blocked', 'done', 'unknown']);

/**
 * @param {Record<string, unknown>} raw
 * @param {readonly string[]} groups — those told: a workspace of another one is in none
 * @returns {HerdrWorkspace[]}
 */
function parseWorkspace(raw, groups) {
  const id = text(raw.id);
  const label = text(raw.label);
  const status = statuses.find((known) => known === raw.status);
  if (id === undefined || label === undefined || typeof raw.number !== 'number' || status === undefined || !Array.isArray(raw.tabs)) return [];
  const icon = text(raw.icon);
  const group = groups.find((name) => name === raw.group);
  return [{ id, number: raw.number, label, ...(icon === undefined ? {} : { icon }), status, activeTab: text(raw.activeTab), ...(raw.hidden === true ? { hidden: true } : {}), ...(group === undefined ? {} : { group }), tabs: raw.tabs.filter(isRecord).flatMap(parseTab) }];
}

/**
 * @param {Record<string, unknown>} raw
 * @returns {HerdrTab[]}
 */
function parseTab(raw) {
  const id = text(raw.id);
  const label = text(raw.label);
  const status = statuses.find((known) => known === raw.status);
  if (id === undefined || label === undefined || typeof raw.number !== 'number' || status === undefined || !Array.isArray(raw.panes)) return [];
  const folder = text(raw.folder);
  return [{ id, number: raw.number, label, status, ...(folder === undefined ? {} : { folder }), ...(raw.lamps === 'off' ? { lamps: /** @type {const} */ ('off') } : {}), panes: raw.panes.filter(isRecord).flatMap(parsePane) }];
}

/**
 * @param {Record<string, unknown>} raw
 * @returns {HerdrPane[]}
 */
function parsePane(raw) {
  const id = text(raw.id);
  const status = statuses.find((known) => known === raw.status);
  if (id === undefined || status === undefined) return [];
  const size = isRecord(raw.size) && Number.isInteger(raw.size.cols) && Number.isInteger(raw.size.rows) ? { cols: Number(raw.size.cols), rows: Number(raw.size.rows) } : undefined;
  const folder = text(raw.folder);
  const activity = typeof raw.activity === 'number' ? raw.activity : undefined;
  return [{ id, agent: text(raw.agent), status, title: text(raw.title), session: text(raw.session), ...(folder === undefined ? {} : { folder }), size, activity, ...(typeof raw.completedAt === 'number' ? { completedAt: raw.completedAt } : {}), ...(raw.hidden === true ? { hidden: /** @type {const} */ (true) } : {}), ...sideOf(raw) }];
}

/**
 * Codex's side conversation open beside a pane's thread, as the reply tells it.
 * @param {Record<string, unknown>} raw
 * @returns {{ side?: string }}
 */
function sideOf(raw) {
  const side = text(raw.side);
  return side === undefined ? {} : { side };
}

/** The lamps that bring a hidden workspace back into the list: an answer not seen, a question, one kept to come back to. */
/** @type {ReadonlySet<import('./lamps.js').Lamp>} */
const waiting = new Set(['ready', 'blocked', 'kept']);

/**
 * The workspaces the sidebar lists, in herdr's order, and those its user hid, kept under its button: one hidden is
 * listed in its place again while one of its agents waits for its user — at work, it stays hidden.
 * @param {readonly HerdrWorkspace[]} workspaces
 * @param {import('./lamps.js').SeenPanes} seen — the answers seen, the lamps out
 * @returns {{ listed: HerdrWorkspace[], hidden: HerdrWorkspace[] }}
 */
export function workspacesShown(workspaces, seen) {
  const waits = (/** @type {HerdrPane} */ pane) => waiting.has(paneLamp(pane, seen));
  const shown = (/** @type {HerdrWorkspace} */ workspace) => workspace.hidden !== true || workspace.tabs.some((tab) => tab.panes.some(waits));
  return { listed: workspaces.filter(shown), hidden: workspaces.filter((workspace) => !shown(workspace)) };
}

/**
 * A place between the ones a list shows as herdr counts it, among all it has — those the list leaves out too: before the
 * same one; past the last shown, right after it.
 * @param {readonly string[]} shown — their ids, in herdr's order
 * @param {readonly string[]} all
 * @param {number} place — 0 before the first shown
 * @returns {number}
 */
export function placeAmongAll(shown, all, place) {
  const next = shown[place];
  if (next !== undefined) return all.indexOf(next);
  const last = shown.at(-1);
  return last === undefined ? all.length : all.indexOf(last) + 1;
}

/**
 * Whether the lists leave a tab out: of a group of workspaces hidden, or outside the folder they are narrowed to.
 * @param {HerdrWorkspace} workspace — the tab's
 * @param {HerdrTab} tab
 */
export function isLeftOut(workspace, tab) {
  return workspace.groupHidden === true || tab.outside === true;
}

/**
 * Every session herdr runs — a pane with a coding agent, in any workspace — in the order asked: those with their lamp
 * lit first — at work, asking, done with an answer not seen, kept to come back to (lamps.js) — then the idle ones,
 * each part as herdr lists its agents, the one whose agent changed state last first; or by that alone. The search
 * keeps those whose workspace, tab or terminal title match, ignoring case, or whose session's id starts with it; those
 * of the tabs the lists leave out are left out here too.
 * @param {readonly HerdrWorkspace[]} workspaces
 * @param {string} search — the search box text
 * @param {import('./lamps.js').SeenPanes} seen — the answers seen, their lamps out
 * @param {SessionOrder} order
 * @returns {{ workspace: HerdrWorkspace, tab: HerdrTab, pane: HerdrPane }[]}
 */
export function sessionsByActivity(workspaces, search, seen, order) {
  const wanted = search.trim().toLowerCase();
  const sessions = workspaces.flatMap((workspace) =>
    workspace.tabs.filter((tab) => !isLeftOut(workspace, tab)).flatMap((tab) => tab.panes.filter((pane) => pane.agent !== undefined).map((pane) => ({ workspace, tab, pane }))),
  );
  const found =
    wanted === ''
      ? sessions
      : sessions.filter(({ workspace, tab, pane }) => [workspace.label, tab.label, pane.title].some((value) => value !== undefined && value.toLowerCase().includes(wanted)) || sessionIdStarts(pane, wanted));
  const lit = (/** @type {HerdrPane} */ pane) => {
    const lamp = paneLamp(pane, seen);
    return lamp !== 'idle' && lamp !== 'unknown';
  };
  /** @param {HerdrPane} one @param {HerdrPane} other */
  const lampsFirst = (one, other) => (order === 'lamps' ? Number(lit(other)) - Number(lit(one)) : 0);
  // the panes herdr has not seen an agent change in last, in herdr's own order
  return found.sort((a, b) => lampsFirst(a.pane, b.pane) || (b.pane.activity ?? -1) - (a.pane.activity ?? -1));
}

/**
 * Where the page goes once a tab moved to another workspace: on one of its terminals, on to it under the new id herdr
 * gave it; none — it stays — on a session's feed, which follows its session, or on anything else.
 * @param {Opened | undefined} opened
 * @param {readonly import('./herdr-commands.js').PaneMoved[]} panes — the tab's
 * @returns {string | undefined}
 */
export function addressAfterMove(opened, panes) {
  const moved = opened?.kind === 'pane' ? panes.find(({ from }) => from === opened.id) : undefined;
  return moved && paneAddress(moved.to);
}

/**
 * The agent herdr runs a session in.
 * @param {HerdrLayout} layout
 * @param {string} sessionId
 * @returns {import('./composer.js').Agent | undefined} — none: it runs in no pane
 */
export function agentOfSession(layout, sessionId) {
  const agent = placeOf(layout, { kind: 'session', id: sessionId })?.pane.agent;
  return agent === 'claude' || agent === 'codex' || agent === 'agy' ? agent : undefined;
}

/**
 * The page address of the tab beside the one open — a swipe goes to it — in herdr's order of its workspace's tabs: its
 * session's feed, or the terminal of a tab with none (tabTarget); the tabs outside the folder the lists are narrowed to
 * are passed by.
 * @param {HerdrLayout} layout
 * @param {Opened} opened
 * @param {'previous' | 'next'} direction
 * @returns {string | undefined} — none past its workspace's first tab or last, or for what no tab holds
 */
export function tabBeside(layout, opened, direction) {
  const place = placeOf(layout, opened);
  if (place === undefined) return undefined;
  const tabs = place.workspace.tabs.filter((tab) => tab === place.tab || tab.outside !== true);
  const at = tabs.indexOf(place.tab);
  const beside = tabs[direction === 'next' ? at + 1 : at - 1];
  return beside === undefined ? undefined : tabTarget(beside);
}

/**
 * A Codex session's side conversations (/btw): over a thread, the one open beside it in its pane; over a side
 * conversation, the thread it forks — as its pane shows it while it is open, else as the session list tells it — and
 * whether it is open in its pane now.
 * @param {HerdrLayout} layout
 * @param {string} sessionId
 * @param {string | undefined} listedThread — the thread the session list tells the session forks, none for a thread
 * @returns {{ beside: string | undefined, thread: string | undefined, open: boolean }}
 */
export function sideLinks(layout, sessionId, listedThread) {
  const panes = panesOf(layout);
  const holding = panes.find((pane) => pane.side === sessionId);
  return { beside: panes.find((pane) => pane.session === sessionId)?.side, thread: holding?.session ?? listedThread, open: holding !== undefined };
}
