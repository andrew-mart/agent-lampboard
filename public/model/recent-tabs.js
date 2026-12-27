// @ts-check
// The tabs opened in the page, the latest first — a session, a terminal — for switching back to them as an editor's
// Ctrl+Tab does (view/tab-switcher.js): herdr's tabs, each once, in the order they were opened.
import { isLeftOut, placeOf } from './herdr.js';
import { isRecord } from './narrow.js';

/**
 * @typedef {import('./herdr.js').Opened} Opened
 * @typedef {{ place: Opened, workspace: import('./herdr.js').HerdrWorkspace, tab: import('./herdr.js').HerdrTab, pane: import('./herdr.js').HerdrPane }} SwitcherEntry
 *   — a herdr tab to switch to: what of it the page opened last, its workspace, and the pane that holds it — the
 *   session's, the terminal's — to be drawn as the session list draws it
 */

const keptAtMost = 40;

/**
 * @param {readonly Opened[]} recent — the latest first
 * @param {Opened} opened — opened now
 * @returns {readonly Opened[]} — the forty opened last
 */
export function noteOpened(recent, opened) {
  return [opened, ...recent.filter((one) => one.kind !== opened.kind || one.id !== opened.id)].slice(0, keptAtMost);
}

/**
 * @param {string} kept — by the browser: JSON, or nothing
 * @returns {readonly Opened[]}
 */
export function parseRecent(kept) {
  /** @type {unknown} */
  let stored;
  try {
    stored = JSON.parse(kept);
  } catch {
    return [];
  }
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((item) => {
    /** @type {Opened['kind'] | undefined} */
    const kind = isRecord(item) && (item.kind === 'session' || item.kind === 'pane') ? item.kind : undefined;
    return isRecord(item) && typeof item.id === 'string' && kind !== undefined ? [{ kind, id: item.id }] : [];
  });
}

/**
 * The tab a workspace opens on, as its user left it: the one of its tabs opened in the page last; none opened yet — the
 * one whose agent is at work, else the one whose agent changed state last; with no agent in any, herdr's active one.
 * @param {import('./herdr.js').HerdrWorkspace} workspace
 * @param {readonly Opened[]} recent — what the page opened, the latest first
 * @returns {import('./herdr.js').HerdrTab | undefined} — none for a workspace without tabs
 */
export function workspaceTab(workspace, recent) {
  const own = { herdr: true, workspaces: [workspace] };
  for (const place of recent) {
    const opened = placeOf(own, place)?.tab;
    if (opened !== undefined) return opened;
  }
  return latestActive(workspace.tabs) ?? workspace.tabs.find((tab) => tab.id === workspace.activeTab) ?? workspace.tabs[0];
}

/**
 * The tab whose agent is at work — of several, the one that started last — else the one whose agent changed state last.
 * @param {readonly import('./herdr.js').HerdrTab[]} tabs
 * @returns {import('./herdr.js').HerdrTab | undefined} — none with no agent in them
 */
function latestActive(tabs) {
  const agents = tabs.flatMap((tab) => tab.panes.filter((pane) => pane.agent !== undefined).map((pane) => ({ tab, atWork: pane.status === 'working', activity: pane.activity ?? -1 })));
  return agents.toSorted((one, other) => Number(other.atWork) - Number(one.atWork) || other.activity - one.activity)[0]?.tab;
}

/**
 * herdr's tabs as they were opened, each once — by what of it was opened last — those herdr no longer has left out, and
 * those the lists leave out — of a hidden group, outside the folder — but the one opened last: the page shows it.
 * @param {readonly Opened[]} recent — the latest first
 * @param {import('./herdr.js').HerdrLayout} layout
 * @returns {readonly SwitcherEntry[]}
 */
export function switcherEntries(recent, layout) {
  /** @type {Set<string>} */
  const listed = new Set();
  return recent.flatMap((place, at) => {
    const found = placeOf(layout, place);
    const pane = found?.tab.panes.find((one) => (place.kind === 'session' ? one.session === place.id : one.id === place.id));
    if (found === undefined || pane === undefined || listed.has(found.tab.id) || (isLeftOut(found.workspace, found.tab) && at > 0)) return [];
    listed.add(found.tab.id);
    return [{ place, workspace: found.workspace, tab: found.tab, pane }];
  });
}
