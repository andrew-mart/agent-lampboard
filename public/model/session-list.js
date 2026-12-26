// @ts-check
// Which sessions the sidebar lists.
import { isWithin } from './folder-filter.js';
import { isRecord, recordOf, text } from './narrow.js';

/**
 * @typedef {{ sdk: 'hidden' | 'shown', history: import('./history.js').History, closed: 'all' | 'only', folder?: string | undefined }} Visibility
 *   — folder: only the sessions that ran in it (folder-filter.js), none: in any
 * @typedef {{ id: string, kind: 'interactive' | 'sdk', title: string | undefined, cwd: string | undefined }} ListItem
 */

/**
 * The herdr workspaces of the sessions: they group the list and are searched by.
 * @typedef {object} Workspaces
 * @property {boolean} herdr — whether the viewer reaches herdr
 * @property {ReadonlyMap<string, string>} of — the workspace of each session, by the session's id
 * @property {ReadonlyMap<string, string>} icons — the icon of each session's workspace, by the session's id, while the
 *   workspace is open
 */

/**
 * @param {unknown} json — the /api/workspaces reply
 * @returns {Workspaces}
 */
export function parseWorkspaces(json) {
  if (!isRecord(json) || json.herdr !== true || !isRecord(json.sessions)) return { herdr: false, of: new Map(), icons: new Map() };
  /** @param {unknown} record */
  const texts = (record) => new Map(Object.entries(recordOf(record, text) ?? {}));
  return { herdr: true, of: texts(json.sessions), icons: texts(json.icons) };
}

/** @param {ListItem} session @param {Visibility} visibility */
function visible(session, { sdk, closed, history, folder }) {
  if (sdk === 'hidden' && session.kind === 'sdk') return false;
  if (folder !== undefined && !isWithin(session.cwd, folder)) return false;
  if (closed === 'all') return true;
  const place = history[session.id];
  return place?.tab !== undefined && !place.open;
}

/** @template {ListItem} T @param {readonly T[]} sessions @param {Visibility} visibility */
export function latestSession(sessions, visibility) {
  return sessions.find((session) => visible(session, visibility));
}

/**
 * SDK sessions (a program drives Claude Code: claude -p, the Agent SDK) are hidden unless shown; the search matches the
 * title, the folder, the herdr workspace, and the tab the session ran in — its name now or before — and its note,
 * ignoring case; or the start of the session's id.
 * @template {ListItem} T
 * @param {readonly T[]} sessions
 * @param {Visibility & { search: string, workspaces: ReadonlyMap<string, string> }} options
 *   — workspaces: the herdr workspace of each session, by its id; empty without herdr; history: where sessions ran in
 *   herdr; closed: only — just the sessions that ran in a herdr tab and do not any more
 * @returns {T[]}
 */
export function listedSessions(sessions, options) {
  const wanted = options.search.trim().toLowerCase();
  return sessions.filter((session) => {
    if (!visible(session, options)) return false;
    if (wanted === '' || session.id.toLowerCase().startsWith(wanted)) return true;
    const place = options.history[session.id];
    const found = [session.title, session.cwd, options.workspaces.get(session.id), place?.tab, ...(place?.earlierTabs ?? []), place?.note].join(' ').toLowerCase();
    return found.includes(wanted);
  });
}

/**
 * The list the page knows, with the sessions that changed since: a changed one replaces its old copy, a new one
 * joins; the latest activity comes first.
 * @template {{ id: string, activeAt: number }} T
 * @param {readonly T[]} known
 * @param {readonly T[]} changed
 * @returns {T[]}
 */
export function mergeSessions(known, changed) {
  const fresh = new Set(changed.map((session) => session.id));
  return [...changed, ...known.filter((session) => !fresh.has(session.id))].sort((a, b) => b.activeAt - a.activeAt);
}

/**
 * The listed sessions by herdr workspace. The list keeps its order — latest activity first — inside each group, and
 * each workspace stands where its latest session does; the sessions with no workspace — most of the old ones — make one
 * group after them all.
 * @template {{ id: string }} T
 * @param {readonly T[]} listed
 * @param {ReadonlyMap<string, string>} workspaces — the workspace of each session, by its id
 * @returns {{ workspace: string | undefined, sessions: T[] }[]}
 */
export function groupedSessions(listed, workspaces) {
  /** @type {Map<string | undefined, T[]>} */
  const groups = new Map();
  for (const session of listed) {
    const workspace = workspaces.get(session.id);
    const group = groups.get(workspace);
    if (group === undefined) groups.set(workspace, [session]);
    else group.push(session);
  }
  const rest = groups.get(undefined);
  groups.delete(undefined);
  return [...groups, ...(rest === undefined ? [] : [/** @type {const} */ ([undefined, rest])])].map(([workspace, sessions]) => ({ workspace, sessions }));
}

/**
 * The rows the sidebar draws: the first so many sessions in the list's order — on a phone, not a thousand: its rows were
 * most of the page's elements — under their workspaces' heads when grouped, a head counting its whole group, drawn or
 * not; and how many sessions are left undrawn, for the button that draws more.
 * @template T
 * @param {readonly { workspace: string | undefined, sessions: readonly T[] }[]} groups — the list in its groups; not
 *   grouped, one of no workspace
 * @param {{ limit: number, heads: 'shown' | 'none' }} options — limit: how many sessions to draw at most
 * @returns {{ rows: ({ kind: 'head', workspace: string | undefined, count: number } | { kind: 'session', session: T })[], left: number }}
 */
export function rowsToDraw(groups, { limit, heads }) {
  /** @type {({ kind: 'head', workspace: string | undefined, count: number } | { kind: 'session', session: T })[]} */
  const rows = [];
  let drawn = 0;
  let all = 0;
  for (const { workspace, sessions } of groups) {
    all += sessions.length;
    const taken = sessions.slice(0, Math.max(0, limit - drawn));
    if (taken.length === 0) continue;
    if (heads === 'shown') rows.push({ kind: 'head', workspace, count: sessions.length });
    for (const session of taken) rows.push({ kind: 'session', session });
    drawn += taken.length;
  }
  return { rows, left: all - drawn };
}
