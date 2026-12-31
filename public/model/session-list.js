// @ts-check
// The sessions as the viewer lists them, and which of them the sidebar shows.
import { isWithin } from './folder-filter.js';
import { count, isRecord, recordOf, text } from './narrow.js';

/**
 * @typedef {object} SessionInfo
 * @property {string} id
 * @property {string} project
 * @property {import('./composer.js').Agent} agent — whose session it is
 * @property {string | undefined} title
 * @property {string | undefined} cwd
 * @property {string | undefined} branch
 * @property {'interactive' | 'sdk'} kind — sdk: a program drives it (claude -p, the Agent SDK)
 * @property {number} modifiedAt
 * @property {number} size
 * @property {number} activeAt — its last prompt or answer
 * @property {string} [side] - of a Codex side conversation (/btw): the thread it forks
 */

/**
 * Where a page's list stands at the viewer: the version told with it, and which run of the viewer told it. Versions of one run
 * come in their order; those of two do not compare, for the viewer's clock may have been set back in between.
 * @typedef {{ run: string, version: number }} ListCursor
 */

/**
 * @param {unknown} json — the sessions of the /api/sessions reply, what is none left out
 * @returns {SessionInfo[]}
 */
export function parseSessions(json) {
  return Array.isArray(json) ? json.map(sessionOf).filter((session) => session !== undefined) : [];
}

/**
 * @param {unknown} json
 * @returns {SessionInfo | undefined}
 */
function sessionOf(json) {
  if (!isRecord(json)) return undefined;
  const [id, project, side] = [text(json.id), text(json.project), text(json.side)];
  const [modifiedAt, size, activeAt] = [count(json.modifiedAt), count(json.size), count(json.activeAt)];
  if (id === undefined || project === undefined || modifiedAt === undefined || size === undefined || activeAt === undefined) return undefined;
  return {
    id,
    project,
    // a viewer from before Codex's sessions names no agent: its sessions are Claude Code's
    agent: json.agent === 'codex' || json.agent === 'agy' ? json.agent : 'claude',
    title: text(json.title),
    cwd: text(json.cwd),
    branch: text(json.branch),
    kind: json.kind === 'sdk' ? 'sdk' : 'interactive',
    modifiedAt,
    size,
    activeAt,
    ...(side === undefined ? {} : { side }),
  };
}

/**
 * Which sessions are listed, whatever is searched for.
 * @typedef {object} Visibility
 * @property {boolean} withSdk — those a program drives too
 * @property {boolean} closedOnly — only those that ran in a herdr tab and do not any more
 * @property {import('./history.js').History} history — where the sessions ran in herdr
 * @property {string | undefined} [folder] - only those that ran in it (folder-filter.js); none, in any
 * @typedef {Pick<SessionInfo, 'id' | 'kind' | 'title' | 'cwd'>} ListItem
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
function visible(session, { withSdk, closedOnly, history, folder }) {
  if (!withSdk && session.kind === 'sdk') return false;
  if (folder !== undefined && !isWithin(session.cwd, folder)) return false;
  if (!closedOnly) return true;
  const place = history[session.id];
  return place?.tab !== undefined && !place.open;
}

/** @template {ListItem} T @param {readonly T[]} sessions @param {Visibility} visibility */
export function latestSession(sessions, visibility) {
  return sessions.find((session) => visible(session, visibility));
}

/**
 * The sessions listed that the search finds: it matches the title, the short name, the folder, the herdr workspace, and the tab the session
 * ran in — its name now or before — and its note, ignoring case; or the start of the session's id.
 * @template {ListItem} T
 * @param {readonly T[]} sessions
 * @param {Visibility & { search: string, workspaces: ReadonlyMap<string, string>, names?: ReadonlyMap<string, string> }} options
 *   — workspaces: the herdr workspace of each session, by its id; empty without herdr; names: the short names, by the ids too
 * @returns {T[]}
 */
export function listedSessions(sessions, options) {
  const wanted = options.search.trim().toLowerCase();
  return sessions.filter((session) => {
    if (!visible(session, options)) return false;
    if (wanted === '' || session.id.toLowerCase().startsWith(wanted)) return true;
    const place = options.history[session.id];
    const found = [session.title, options.names?.get(session.id), session.cwd, options.workspaces.get(session.id), place?.tab, ...(place?.earlierTabs ?? []), place?.note].join(' ').toLowerCase();
    return found.includes(wanted);
  });
}

/**
 * The list the page knows, with the sessions that changed since: a changed one replaces its old copy, a new one
 * joins; the latest activity comes first.
 * @template {{ id: string, activeAt: number }} T
 * @param {readonly T[]} known
 * @param {readonly T[]} changed
 * @returns {readonly T[]} — with none changed, the very same
 */
export function mergeSessions(known, changed) {
  if (changed.length === 0) return known;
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
 * @param {{ limit: number, isGrouped: boolean }} options — limit: how many sessions to draw at most
 * @returns {{ rows: ({ kind: 'head', workspace: string | undefined, count: number } | { kind: 'session', session: T })[], left: number }}
 */
export function rowsToDraw(groups, { limit, isGrouped }) {
  /** @type {({ kind: 'head', workspace: string | undefined, count: number } | { kind: 'session', session: T })[]} */
  const rows = [];
  let drawn = 0;
  let all = 0;
  for (const { workspace, sessions } of groups) {
    all += sessions.length;
    const taken = sessions.slice(0, Math.max(0, limit - drawn));
    if (taken.length === 0) continue;
    if (isGrouped) rows.push({ kind: 'head', workspace, count: sessions.length });
    for (const session of taken) rows.push({ kind: 'session', session });
    drawn += taken.length;
  }
  return { rows, left: all - drawn };
}
