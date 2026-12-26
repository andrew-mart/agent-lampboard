// @ts-check
// The notes and pinned files kept before desks — in the viewer's own files, per project folder — moved onto desks
// (desk-files.js), each folder's onto one in that very folder: its notes, their history, the files pinned to it. A folder
// no session tells any more, or one gone from the disk, has its desk kept by the viewer under the old key, to be moved
// where it belongs. Each folder is taken up by its desk, and a herdr workspace by the desk of its sessions with most on
// it. The old files are left as they are; the report of what went where is written beside them, and while it is there
// the move does not run again. Cut short and run again, the move adds to a desk only what is not on it yet.
import { stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isRecord } from '../public/model/narrow.js';
import { parseSteps } from '../public/model/notes-history.js';
import { notesFolderOf, parseNotes } from '../public/model/notes.js';
import { parsePins } from '../public/model/pins.js';
import { deskPathIn, withAdded } from './desk-files.js';
import { folderKey } from './folders.js';
import { createStateFile } from './state-file.js';

/**
 * @typedef {{ id: string, agent: import('../public/model/composer.js').Agent, project: string, cwd: string | undefined, startedIn: string | undefined }} KnownSession
 * @typedef {{ key: string, folder: string, path: string, notes: number, pins: number, steps: number, orphaned: boolean }} MovedDesk
 *   — key: the folder's under the old files; notes, pins, steps: how many of each it had there
 * @typedef {{ moved: false } | { moved: true, desks: readonly MovedDesk[], workspaces: Readonly<Record<string, string>> }} DeskMoveReport
 *   — moved: false when the move ran before
 */

/**
 * @typedef {object} Migration
 * @property {string} notes - is the old file of the notes
 * @property {string} history - is the old file of their changes
 * @property {string} pins - is the old file of the pinned files
 * @property {string} report - is the file that tells what went where
 * @property {string} orphans - is the folder for the desks of folders not known
 * @property {import('./desk-files.js').DeskFiles} files
 * @property {Pick<import('./desks.js').Desks, 'adopt'>} desks
 * @property {readonly KnownSession[]} sessions
 * @property {(sessionId: string) => string | undefined} workspaceOf - tells the herdr workspace a session runs or ran in
 */

/**
 * @param {Migration} migration
 * @returns {Promise<DeskMoveReport>}
 */
export async function moveToDesks({ notes, history, pins, report, orphans, files, desks, sessions, workspaceOf }) {
  if (await stat(report).then(() => true, () => false)) return { moved: false };
  const kept = { notes: await keptIn(notes, 'notes'), history: await keptIn(history, 'history of the notes'), pins: await keptIn(pins, 'pinned files') };
  const pinnedFolders = Object.keys(kept.pins).filter((key) => key.startsWith('folder:')).map((key) => key.slice('folder:'.length));
  /** @type {MovedDesk[]} */
  const moved = [];
  for (const key of new Set([...Object.keys(kept.notes), ...Object.keys(kept.history), ...pinnedFolders])) {
    const found = await folderOf(key, sessions);
    const folder = found ?? join(orphans, key);
    const name = found === undefined ? key : basename(found);
    const path = deskPathIn(folder, name);
    const there = { notes: parseNotes(kept.notes[key]), pins: parsePins(kept.pins[`folder:${key}`]), history: parseSteps(kept.history[key]) };
    await files.make(path, name);
    await files.change(path, (desk) => withAdded(desk, there));
    moved.push({ key, folder, path, notes: there.notes.length, pins: there.pins.length, steps: there.history.length, orphaned: found === undefined });
  }
  /** @type {Record<string, string>} */
  const folders = {};
  for (const desk of moved) if (!desk.orphaned) folders[folderKey(desk.folder)] = desk.path;
  const workspaces = workspaceDesks(moved, sessions, workspaceOf);
  // The desks kept by the viewer are in no session's folder. They are offered as if taken up lately, to be found and moved
  await desks.adopt({ workspaces, folders, recent: moved.filter((desk) => desk.orphaned).map((desk) => desk.path) });
  await writeFile(report, `${JSON.stringify({ at: new Date().toISOString(), desks: moved, workspaces }, null, 2)}\n`);
  return { moved: true, desks: moved, workspaces };
}

/**
 * The folder a key of the old files names: the one its sessions started in — Codex's, the one it ran in — the one most of
 * them did; none where no session tells it, or it is gone from the disk.
 * @param {string} key
 * @param {readonly KnownSession[]} sessions
 * @returns {Promise<string | undefined>}
 */
async function folderOf(key, sessions) {
  /** @type {Map<string, number>} */
  const counted = new Map();
  for (const session of sessions) {
    const folder = session.agent === 'codex' ? session.cwd : session.startedIn;
    if (folder !== undefined && notesFolderOf(session) === key) counted.set(folder, (counted.get(folder) ?? 0) + 1);
  }
  const [most] = [...counted].sort((one, other) => other[1] - one[1]);
  if (most === undefined) return undefined;
  return (await stat(most[0]).then((info) => info.isDirectory(), () => false)) ? most[0] : undefined;
}

/**
 * Each herdr workspace's desk: of the desks its sessions' folders went onto, the one with most on it.
 * @param {readonly MovedDesk[]} moved
 * @param {readonly KnownSession[]} sessions
 * @param {(sessionId: string) => string | undefined} workspaceOf
 * @returns {Record<string, string>}
 */
function workspaceDesks(moved, sessions, workspaceOf) {
  const byKey = new Map(moved.map((desk) => [desk.key, desk]));
  const weight = (/** @type {MovedDesk} */ desk) => desk.notes + desk.pins;
  /** @type {Map<string, MovedDesk>} */
  const heaviest = new Map();
  for (const session of sessions) {
    const label = workspaceOf(session.id);
    const key = notesFolderOf(session);
    const desk = key === undefined ? undefined : byKey.get(key);
    if (label === undefined || desk === undefined) continue;
    const other = heaviest.get(label);
    if (other === undefined || weight(desk) > weight(other)) heaviest.set(label, desk);
  }
  /** @type {Record<string, string>} */
  const paths = {};
  for (const [label, desk] of heaviest) paths[label] = desk.path;
  return paths;
}

/**
 * Reads one of the old files. One that cannot be read, or is broken, stops the move: nothing is to be taken for moved that
 * was not.
 * @param {string} file
 * @param {string} what
 */
function keptIn(file, what) {
  /** @type {import('./state-file.js').StateFile<Readonly<Record<string, unknown>>>} */
  const kept = createStateFile(file, { what, empty: {}, parse: (json) => (isRecord(json) ? json : undefined), startsOver: false });
  return kept.read();
}
