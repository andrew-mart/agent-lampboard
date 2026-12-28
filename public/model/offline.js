// @ts-check
// Reading offline: which sessions the page keeps a copy of, and how much of each.
import { isRecord, text } from './narrow.js';
import { mergeSessions } from './session-list.js';

/**
 * @typedef {{ id: string, activeAt: number }} ListRow
 * @typedef {{ sessions: readonly ListRow[], savedAt: number } & import('./session-list.js').ListCursor} ListCopy
 * @typedef {{ since: number, changed: readonly ListRow[] }} ListDelta — what changed since a version of the same run
 * @typedef {ListCopy & { base: number }} ListUpdates
 */

// Bound the cost of rewriting the changes, even when a batch job creates many distinct sessions.
const maxUpdates = 256;

/** @param {unknown} value @returns {value is readonly ListRow[]} */
function isList(value) {
  return Array.isArray(value) && value.every((row) => isRecord(row) && typeof row.id === 'string' && typeof row.activeAt === 'number');
}

/** Which run of the viewer a copy is of: one saved before the viewer told that is of none that it knows. @param {Record<string, unknown>} copy */
const runOf = (copy) => text(copy.run) ?? '';

/** @param {unknown} value @returns {ListUpdates | undefined} */
export function listUpdates(value) {
  if (!isRecord(value) || typeof value.base !== 'number' || typeof value.version !== 'number' ||
      typeof value.savedAt !== 'number' || !isList(value.sessions)) return undefined;
  return { base: value.base, run: runOf(value), version: value.version, savedAt: value.savedAt, sessions: value.sessions };
}

/** @param {unknown} value @param {ListUpdates | undefined} updates */
export function restoredList(value, updates) {
  if (!isRecord(value) || typeof value.savedAt !== 'number' || !isList(value.sessions)) return undefined;
  const run = runOf(value);
  const version = typeof value.version === 'number' ? value.version : undefined;
  if (updates && updates.run === run && updates.base === version && updates.version > version) {
    return { sessions: mergeSessions(value.sessions, updates.sessions), run, version: updates.version, savedAt: updates.savedAt };
  }
  return { sessions: value.sessions, savedAt: value.savedAt, run, version };
}

/**
 * @param {ListCopy} copy
 * @param {ListDelta | undefined} delta
 * @param {ListUpdates | undefined} there — what the browser has: another tab may have written it
 * @returns {{ full: ListCopy | undefined, updates: ListUpdates } | undefined}
 */
export function listWrite(copy, delta, there) {
  const { run, version, savedAt } = copy;
  // of a run before, it says nothing of this one, whatever its version
  const previous = there?.run === run ? there : undefined;
  if (previous && previous.version >= version) return undefined;
  if (delta && previous && delta.since === previous.version && delta.changed.length <= maxUpdates) {
    const sessions = mergeSessions(previous.sessions, delta.changed);
    if (sessions.length <= maxUpdates) return { full: undefined, updates: { base: previous.base, run, version, savedAt, sessions } };
  }
  return { full: copy, updates: { base: version, run, version, savedAt, sessions: [] } };
}

/**
 * The sessions to fetch a copy of while the viewer is reachable: the latest ones worked on in a terminal (not ones a
 * program drives), within a recent stretch of time, whose saved copy misses their latest messages or that have none.
 * @param {readonly { id: string, kind: 'interactive' | 'sdk', activeAt: number }[]} sessions
 * @param {ReadonlyMap<string, { lastActivity: number | undefined }>} saved — the copies the page has, by session
 * @param {{ now: number, limit: number, withinMs: number }} options — limit: how many of the latest sessions to keep
 * @returns {string[]}
 */
export function sessionsToSave(sessions, saved, { now, limit, withinMs }) {
  return sessions
    .filter((session) => session.kind === 'interactive' && now - session.activeAt <= withinMs)
    .sort((a, b) => b.activeAt - a.activeAt)
    .slice(0, limit)
    .filter((session) => {
      const copy = saved.get(session.id)?.lastActivity;
      return copy === undefined || copy < session.activeAt;
    })
    .map((session) => session.id);
}

/**
 * When the last prompt or answer among these entries was written — compared with the session list, it tells a copy kept
 * that misses newer messages; none among them, none.
 * @param {readonly unknown[]} entries
 * @returns {number | undefined}
 */
export function lastActivityOf(entries) {
  const written = entries.flatMap((entry) => {
    const stamp = isRecord(entry) && (entry.type === 'user' || entry.type === 'assistant') ? text(entry.timestamp) : undefined;
    const time = stamp === undefined ? Number.NaN : Date.parse(stamp);
    return Number.isNaN(time) ? [] : [time];
  });
  return written.length === 0 ? undefined : Math.max(...written);
}

/** How many of a session's latest entries are kept to read offline. */
export const keptEntries = 3000;
