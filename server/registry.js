// @ts-check
// The registry of running sessions that Claude Code maintains: ~/.claude/sessions/<pid>.json — which process has
// which session open.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord, text } from '../public/model/narrow.js';

/**
 * What the registry tells of an open session.
 * @typedef {object} LiveRecord
 * @property {number} pid
 * @property {number | undefined} startedAt When the process started. The number of a process goes to another once it is
 *   gone, and this tells the two apart.
 * @property {string} sessionId
 * @property {number | undefined} openSince When the process opened the session: as it started, or as it went over to it from
 *   another one (/resume, /clear).
 * @property {string | undefined} cwd The session's folder.
 * @property {string} status
 * @property {number | undefined} statusSince Since when it has that status, in ms.
 * @property {number} updatedAt
 * @property {boolean} isParked Claude Code moved it to the background, where it goes on under another id. The process's
 *   terminal shows the agents view then, or whatever session was opened from it (2.1.358, by ← in its empty box).
 */

/**
 * A session's process told apart from others: by its number and when it started — the number goes to another process
 * once it is gone.
 * @param {LiveRecord} record
 * @returns {string}
 */
export function processKey(record) {
  return `${record.pid}@${String(record.startedAt)}`;
}

/**
 * @param {string} dir — ~/.claude/sessions
 * @returns {Promise<readonly unknown[]>}
 */
export async function readSessionRecords(dir) {
  const names = await readdir(dir).catch(() => []);
  const records = await Promise.all(
    names
      .filter((name) => /^\d+\.json$/.test(name))
      .map(async (name) => {
        const content = await readFile(join(dir, name), 'utf8').catch(() => undefined);
        try {
          return content === undefined ? undefined : JSON.parse(content);
        } catch {
          return undefined; // the file is being rewritten right now — it will be read on the next poll
        }
      }),
  );
  return records.filter((record) => record !== undefined);
}

/**
 * The latest record of each interactive session: a session may have been reopened in another process. One moved to the
 * background gives way to any that is not.
 * @param {readonly unknown[]} records — contents of ~/.claude/sessions/<pid>.json
 * @returns {Map<string, LiveRecord>} — by session id
 */
export function latestRecords(records) {
  /** @type {Map<string, LiveRecord>} */
  const latest = new Map();
  for (const raw of records) {
    const record = parseRecord(raw);
    if (record === undefined) continue;
    const known = latest.get(record.sessionId);
    if (known === undefined || (known.isParked === record.isParked ? record.updatedAt > known.updatedAt : known.isParked)) latest.set(record.sessionId, record);
  }
  return latest;
}

/**
 * Lists the interactive sessions that are open, each with its folder and since when it is open. A session has no transcript
 * before its first message, so only the registry tells of it then.
 * @param {readonly unknown[]} records — contents of ~/.claude/sessions/<pid>.json
 * @returns {import('./sessions.js').StartedSession[]}
 */
export function startedSessions(records) {
  return [...latestRecords(records).values()].flatMap(({ sessionId, cwd, openSince }) => (cwd === undefined || openSince === undefined ? [] : [{ id: sessionId, cwd, startedAt: openSince, agent: 'claude' }]));
}

/**
 * @param {unknown} raw — contents of ~/.claude/sessions/<pid>.json
 * @returns {LiveRecord | undefined}
 */
function parseRecord(raw) {
  if (!isRecord(raw) || raw.kind !== 'interactive' || typeof raw.pid !== 'number') return undefined;
  const sessionId = text(raw.sessionId);
  const status = text(raw.status);
  const statusSince = typeof raw.statusUpdatedAt === 'number' ? raw.statusUpdatedAt : undefined;
  const updatedAt = typeof raw.updatedAt === 'number' ? raw.updatedAt : 0;
  const startedAt = typeof raw.startedAt === 'number' ? raw.startedAt : undefined;
  const openSince = typeof raw.sessionSince === 'number' ? raw.sessionSince : startedAt;
  return sessionId === undefined || status === undefined ? undefined : { pid: raw.pid, startedAt, sessionId, openSince, cwd: text(raw.cwd), status, statusSince, updatedAt, isParked: typeof raw.parkedJobId === 'string' };
}

/**
 * The records whose process runs now. Claude Code takes its record away when it ends; one ended with the computer — a
 * restart, a container brought up again — or killed leaves it behind, its session taken for open: its process is gone,
 * or it started before the computer did, its number given to another process since (Windows gives a freed one to the
 * next soon). One that does not tell when it started counts while a process of its number runs.
 * @param {readonly unknown[]} records — contents of ~/.claude/sessions/<pid>.json
 * @param {{ alive: (pid: number) => boolean, bootedAt: number }} system — alive: whether a process of this number runs
 *   (agy-live.js: processAlive); bootedAt: when the computer started, ms
 * @returns {unknown[]}
 */
export function runningRecords(records, { alive, bootedAt }) {
  return records.filter((raw) => isRecord(raw) && typeof raw.pid === 'number' && alive(raw.pid) && !(typeof raw.startedAt === 'number' && raw.startedAt < bootedAt));
}
