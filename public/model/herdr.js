// @ts-check
// What herdr shows, as the page gets it from /api/herdr (server/herdr-view.js): workspaces, their tabs, the panes in
// them — and in a pane with Claude Code, its session.
import { parseIcon } from './icon-choice.js';
import { groupLamp, paneLamp } from './lamps.js';
import { isRecord, text } from './narrow.js';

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
 *   folder: the one its first pane is in, as herdr tells it; lamps: its user turned its lamps off (server/unlit-tabs.js);
 *   outside: open outside the folder the lists are narrowed to, the page's own mark (folder-filter.js: markOutside)
 * @typedef {{ id: string, number: number, label: string, icon?: string | undefined, status: AgentStatus, activeTab: string | undefined, hidden?: true, group?: string, groupHidden?: true, tabs: readonly HerdrTab[] }} HerdrWorkspace
 *   icon: the emoji it is marked with (server/workspace-icons.js); hidden: its user hid it from the sidebar's list, to
 *   keep it open out of the way (server/hidden-workspaces.js); group: the name of the group it is listed in
 *   (workspace-groups.js), none: in no group; groupHidden: of a group the lists leave out now, the page's own mark
 *   (group-filter.js: markHiddenGroups)
 * @typedef {{ herdr: boolean, claudeGpt?: true, agy?: true, restartEnv?: readonly string[], recentIcons?: readonly string[], groups?: readonly string[], workspaces: readonly HerdrWorkspace[] }} HerdrLayout — herdr: whether it answers;
 *   agy: a new tab may start Antigravity CLI — it has run on the viewer's computer; restartEnv: the variables a session
 *   restarted from the page starts with, each NAME=VALUE, none when there are none; recentIcons: the icons put on tabs
 *   and workspaces last, the latest first (model/recent-icons.js), none before any; groups: the workspaces' groups by
 *   name, in their order, none before any
 * @typedef {{ ok: true, target: string } | { ok: false, error: 'no-folder' | 'failed' }} NewTab — a tab opened from the page; target:
 *   its page address; no-folder: the folder it was asked for in is not there
 * @typedef {'lamps' | 'activity'} SessionOrder — the sessions with their lamp lit first, or by the latest change alone
 * @typedef {'shell' | 'claude' | 'claude-gpt' | 'codex' | 'agy'} TabStart — the shell, ordinary Claude Code, Claude Code through GPT, Codex, or
 *   Antigravity CLI
 * @typedef {'as-it-ran' | 'claude' | 'claude-gpt'} RestartLauncher — what a Claude Code session restarts in: the launcher
 *   it ran in, ordinary Claude Code, or Claude Code through GPT
 * @typedef {'refuse' | 'create'} MissingFolder — what a new workspace does of a folder that is not there: opens nothing,
 *   or makes it first
 * @typedef {{ ok: true, target: string } | { ok: false, error: 'empty' | 'no-folder' | 'not-created' | 'failed' }} NewWorkspace — a
 *   workspace opened from the page; target: its first pane's page address; no-folder: the folder is not there;
 *   not-created: it could not be made
 * @typedef {{ ok: true } | { ok: false, error: 'empty' | 'failed' }} TabChange — a tab renamed or closed from the page; empty: a name of
 *   nothing but spaces; failed: herdr did not do it
 * @typedef {{ from: string, to: string }} PaneMoved — a pane herdr moved: its id before, and the new one it gave it
 * @typedef {{ ok: true, panes: readonly PaneMoved[] } | { ok: false, error: 'failed' }} TabMoved — a tab moved to another
 *   workspace from the page; panes: its panes, under their new ids — none told by herdr left out
 * @typedef {{ kind: 'session', id: string } | { kind: 'pane', id: string }} Opened — what the page shows: a session's
 *   feed, or a pane's terminal
 */

/** A name typed on the page as the viewer keeps it, on one line. @param {string} name */
export function onOneLine(name) {
  return name.replace(/\s+/g, ' ').trim();
}

/** How many characters of a session's id name its tab, as its id's first part does: b0b4221e. */
const sessionIdShown = 8;

/**
 * A tab as the page names it: by the name it was given; one nobody named — herdr numbers it by its place among its
 * workspace's tabs — by the session running in it, its id's first characters, which tell it apart where a number does
 * not; with none running there, by its number.
 * @param {HerdrWorkspace} workspace
 * @param {HerdrTab} tab
 * @returns {string}
 */
export function tabName(workspace, tab) {
  const numbered = tab.label === String(workspace.tabs.findIndex((one) => one.id === tab.id) + 1);
  const prefix = numbered ? idPrefixOf(tab) : undefined;
  return prefix ?? tab.label;
}

/**
 * The first characters of the id of the session running in a tab — what names a tab nobody named, and what may go ahead
 * of a name given it; none while no session runs there.
 * @param {HerdrTab} tab
 * @returns {string | undefined}
 */
export function idPrefixOf(tab) {
  return tab.panes.find((pane) => pane.session !== undefined)?.session?.slice(0, sessionIdShown);
}

/**
 * A tab's name told apart from its session's id ahead of it — a word of its own there.
 * @param {string} name — without its icon (tab-icon.js)
 * @param {string} prefix — the session's id's first characters (idPrefixOf)
 * @returns {{ prefixed: boolean, name: string }}
 */
export function splitIdPrefix(name, prefix) {
  const words = name.trim();
  if (words === prefix) return { prefixed: true, name: '' };
  return words.startsWith(`${prefix} `) ? { prefixed: true, name: words.slice(prefix.length).trim() } : { prefixed: false, name: words };
}

/**
 * A name with its session's id ahead of it.
 * @param {string} prefix — the session's id's first characters (idPrefixOf)
 * @param {string} name
 */
export function withIdPrefix(prefix, name) {
  return [prefix, name.trim()].filter((part) => part !== '').join(' ');
}

/**
 * The page address a tab opens: the feed of its Claude Code session, or else the terminal of its pane — a shell, nvim,
 * another agent. A tab split into panes opens the one with a session, else its first pane.
 * @param {HerdrTab} tab
 * @returns {string | undefined} — none for a tab without panes
 */
export function tabTarget(tab) {
  const session = tab.panes.find((pane) => pane.session !== undefined)?.session;
  if (session !== undefined) return `#/${session}`;
  const [first] = tab.panes;
  return first === undefined ? undefined : `#/pane/${first.id}`;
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
 * The session Claude Code started in a pane since the page opened its terminal: the page goes to it.
 * @param {HerdrLayout} layout
 * @param {string} paneId
 * @param {string | undefined} sessionWhenOpened — the pane's session when the page opened its terminal
 * @returns {string | undefined}
 */
export function paneSession(layout, paneId, sessionWhenOpened) {
  const pane = panesOf(layout).find((known) => known.id === paneId);
  return pane?.session === sessionWhenOpened ? undefined : pane?.session;
}

/**
 * The session a session's pane went on with — /clear, /new or /resume typed in its tab: the one in the pane it was in
 * before, while it is in none now.
 * @param {HerdrLayout} before — what herdr showed last time
 * @param {HerdrLayout} after — what it shows now
 * @param {string} sessionId
 * @returns {string | undefined}
 */
export function successorIn(before, after, sessionId) {
  const was = panesOf(before).find((pane) => pane.session === sessionId);
  const now = panesOf(after);
  if (was === undefined || now.some((pane) => pane.session === sessionId)) return undefined;
  return now.find((pane) => pane.id === was.id)?.session;
}

/**
 * @param {HerdrLayout} layout
 * @returns {HerdrPane[]} — of every tab of every workspace
 */
function panesOf(layout) {
  return layout.workspaces.flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes));
}

/**
 * The workspace and tab of what the page shows, if herdr has it in a pane.
 * @param {HerdrLayout} layout
 * @param {Opened} opened
 * @returns {{ workspace: HerdrWorkspace, tab: HerdrTab } | undefined}
 */
export function placeOf(layout, opened) {
  for (const workspace of layout.workspaces) {
    for (const tab of workspace.tabs) {
      if (tab.panes.some((pane) => (opened.kind === 'session' ? pane.session === opened.id : pane.id === opened.id))) return { workspace, tab };
    }
  }
  return undefined;
}

/**
 * Before its first message a session only has the working folder of its terminal.
 * @param {HerdrLayout} layout
 * @param {string} id
 * @returns {string | undefined}
 */
export function runningSessionFolder(layout, id) {
  const tab = placeOf(layout, { kind: 'session', id })?.tab;
  if (tab === undefined) return undefined;
  if (tab.panes[0]?.session === id) return tab.folder;
  return tab.panes.find((pane) => pane.session === id)?.folder;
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
 * What the address opens: #/<session id> — the session's feed, #/pane/<herdr pane id> — the pane's terminal.
 * @param {string} hash — location.hash
 * @returns {Opened | undefined} — none: the session list
 */
export function openedAt(hash) {
  const session = /^#\/([0-9a-f-]{36})$/i.exec(hash)?.[1];
  if (session !== undefined) return { kind: 'session', id: session };
  const pane = /^#\/pane\/([\w:-]+)$/.exec(hash)?.[1];
  return pane === undefined ? undefined : { kind: 'pane', id: pane };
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
  /** @type {{ agy?: true }} */
  const agy = json.agy === true ? { agy: true } : {};
  return { herdr: true, ...(json.claudeGpt === true ? { claudeGpt: /** @type {const} */ (true) } : {}), ...agy, ...(restartEnv.length === 0 ? {} : { restartEnv }), ...(recentIcons.length === 0 ? {} : { recentIcons }), ...(groups.length === 0 ? {} : { groups }), workspaces: json.workspaces.filter(isRecord).flatMap((raw) => parseWorkspace(raw, groups)) };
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
  const shown = (/** @type {HerdrWorkspace} */ workspace) => workspace.hidden !== true || waiting.has(groupLamp(workspace.status, workspace.tabs.flatMap((tab) => tab.panes), seen));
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
 * Reply of /api/tab/rename and /api/tab/close; any other — or none, the viewer out of reach — is a change not made.
 * @param {unknown} json
 * @returns {TabChange}
 */
export function parseTabChange(json) {
  if (isRecord(json) && json.ok === true) return { ok: true };
  return { ok: false, error: isRecord(json) && json.error === 'empty' ? 'empty' : 'failed' };
}

/**
 * Reply of /api/tab/to-workspace: the tab's panes under their new ids — one told without them left out; any other reply —
 * or none, the viewer out of reach — is a tab not moved.
 * @param {unknown} json
 * @returns {TabMoved}
 */
export function parseTabMoved(json) {
  if (!isRecord(json) || json.ok !== true || !Array.isArray(json.panes)) return { ok: false, error: 'failed' };
  return { ok: true, panes: json.panes.flatMap(paneMovedOf) };
}

/**
 * @param {unknown} json — a pane in the /api/tab/to-workspace reply
 * @returns {PaneMoved[]} — none: not one
 */
function paneMovedOf(json) {
  const from = isRecord(json) ? text(json.from) : undefined;
  const to = isRecord(json) ? text(json.to) : undefined;
  return from === undefined || to === undefined ? [] : [{ from, to }];
}

/**
 * Where the page goes once a tab moved to another workspace: on one of its terminals, on to it under the new id herdr
 * gave it; none — it stays — on a session's feed, which follows its session, or on anything else.
 * @param {string} hash — location.hash
 * @param {readonly PaneMoved[]} panes — the tab's
 * @returns {string | undefined}
 */
export function addressAfterMove(hash, panes) {
  const opened = openedAt(hash);
  const moved = opened?.kind === 'pane' ? panes.find(({ from }) => from === opened.id) : undefined;
  return moved === undefined ? undefined : `#/pane/${moved.to}`;
}

/**
 * Reply of /api/tab/new — a tab opened, or not for its folder; any other — or none, the viewer out of reach — is a tab
 * not opened.
 * @param {unknown} json
 * @returns {NewTab}
 */
export function parseNewTab(json) {
  const target = isRecord(json) && json.ok === true ? text(json.target) : undefined;
  if (target !== undefined) return { ok: true, target };
  return { ok: false, error: isRecord(json) && json.error === 'no-folder' ? 'no-folder' : 'failed' };
}

/**
 * The /api/workspace/new reply.
 * @param {unknown} json
 * @returns {NewWorkspace}
 */
export function parseNewWorkspace(json) {
  const target = isRecord(json) && json.ok === true ? text(json.target) : undefined;
  if (target !== undefined) return { ok: true, target };
  const error = isRecord(json) ? json.error : undefined;
  return { ok: false, error: error === 'empty' || error === 'no-folder' || error === 'not-created' ? error : 'failed' };
}

/**
 * The agent of a session the list has no transcript of yet — Codex writes its thread's file only with the thread's
 * first message, Antigravity CLI its conversation's with its first step — the one herdr runs it in: Codex's in a Codex
 * pane, agy's in an agy pane; in a Claude pane, or in none, Claude Code's.
 * @param {HerdrLayout} layout
 * @param {string} sessionId
 * @returns {import('./composer.js').Agent}
 */
export function agentOfSession(layout, sessionId) {
  const pane = panesOf(layout).find((one) => one.session === sessionId && (one.agent === 'codex' || one.agent === 'agy'));
  if (pane?.agent === 'codex') return 'codex';
  return pane?.agent === 'agy' ? 'agy' : 'claude';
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
