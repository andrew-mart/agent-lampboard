// @ts-check
// The desks sessions work at (desk-files.js): which one is a session's, made and chosen from the page, moved, and what is
// on it. A herdr workspace has the desk chosen for it: all its sessions are at it, wherever each started. A session with
// none chosen for its workspace — or with no workspace — is at the desk chosen for the folder it started in or a folder
// above, else at a desk found in the .desks of that folder or one above, the nearest. The first note or file pinned
// where there is none makes one: in the folder the session started in, named after its workspace, else after the folder.
// Which desk is chosen for what is kept on this computer: { workspaces: { <label>: <desk> }, folders: { <folder>: <desk> },
// recent: [<desk>, …] }.
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename, dirname, parse } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isRecord, recordOf, text } from '../public/model/narrow.js';
import { recordStep, stepOf } from '../public/model/notes-history.js';
import { changeNotes } from '../public/model/notes.js';
import { changePins } from '../public/model/pins.js';
import { deskFolder, deskPathIn } from './desk-files.js';
import { folderKey } from './folders.js';
import { createStateFile, fileBehind } from './state-file.js';

/**
 * @typedef {import('../public/model/notes.js').Note} Note
 * @typedef {import('../public/model/notes.js').NoteChange} NoteChange
 * @typedef {import('../public/model/pins.js').Pin} Pin
 * @typedef {import('../public/model/pins.js').PinChange} PinChange
 * @typedef {import('../public/model/notes-history.js').NoteStep} NoteStep
 * @typedef {import('./desk-files.js').Desk} Desk
 * @typedef {import('./desk-files.js').DeskFiles} DeskFiles
 * @typedef {{ startedIn: string | undefined, workspace: string | undefined }} SessionPlace — the folder a session started
 *   in, and the herdr workspace it runs or ran in: none of each when it is not known
 * @typedef {{ path: string, name: string, folder: string }} DeskRef — a desk's file, its name, the folder it is of
 * @typedef {{ ok: true, path: string } | { ok: false, error: 'exists' | 'no-desk' }} DeskMove
 * @typedef {{ workspaces: Readonly<Record<string, string>>, folders: Readonly<Record<string, string>>, recent: readonly string[] }} Chosen
 * @typedef {ReturnType<typeof createDesks>} Desks
 */

/** How many desks taken up lately are offered among the others. */
const keptRecent = 20;

/**
 * The folder a session's work is in, for its desk: the one it started in; Codex's, the one it runs in.
 * @param {{ agent: import('../public/model/composer.js').Agent, cwd: string | undefined, startedIn: string | undefined }} session
 */
export function workFolderOf({ agent, cwd, startedIn }) {
  return agent === 'codex' ? cwd : startedIn;
}

/**
 * @param {{ registry: string, files: DeskFiles, limit: number, place: (sessionId: string) => Promise<SessionPlace | undefined> }} deps
 *   — registry: the file of which desk is chosen for what; limit: how many changes of its notes a desk keeps; place: a
 *   session's, none for a session not known
 */
export function createDesks({ registry, files, limit, place }) {
  /** @type {import('./state-file.js').StateFile<Chosen>} */
  const choices = createStateFile(registry, { what: 'desks chosen', empty: { workspaces: {}, folders: {}, recent: [] }, parse: chosenIn, startsOver: false });
  /** @param {string} path @returns {Promise<DeskRef | undefined>} — none where there is no desk */
  const refOf = async (path) => {
    const desk = await files.read(path);
    return desk === undefined ? undefined : { path, name: desk.name, folder: deskFolder(path) };
  };

  /** @param {string} path */
  const isThere = async (path) => (await files.read(path)) !== undefined;
  /**
   * The desk a session is at: its workspace's, else its folder's or one above it — chosen, else found there.
   * @param {SessionPlace} where
   * @param {Chosen} chosen
   * @returns {Promise<string | undefined>}
   */
  const deskAt = async ({ startedIn, workspace }, chosen) => {
    const forWorkspace = workspace === undefined ? undefined : chosen.workspaces[workspace];
    if (forWorkspace !== undefined && (await isThere(forWorkspace))) return forWorkspace;
    if (startedIn === undefined) return undefined;
    for (const folder of upward(startedIn)) {
      const forFolder = chosen.folders[folderKey(folder)];
      if (forFolder !== undefined && (await isThere(forFolder))) return forFolder;
      for (const found of await files.inFolder(folder)) if (await isThere(found)) return found;
    }
    return undefined;
  };
  /**
   * Does something at a session's desk. When the desk is moved between its being found and that, it is looked for again.
   * @template Done
   * @param {SessionPlace} where
   * @param {(path: string | undefined, chosen: Chosen) => Promise<Done | undefined>} act — gets the desk's file, or
   *   undefined where the session has no desk. It tells undefined when the desk is not there any more
   * @returns {Promise<Done | undefined>}
   */
  const atDesk = async (where, act) => {
    for (;;) {
      const chosen = await choices.read();
      const path = await deskAt(where, chosen);
      // a desk moved while it was looked for may have been passed over
      if (!isDeepStrictEqual(await choices.read(), chosen)) continue;
      const done = await act(path, chosen);
      if (done !== undefined || path === undefined) return done;
    }
  };
  /** @param {SessionPlace} where @param {string} path */
  const takeUp = (where, path) => choices.change((chosen) => withTakenUp(chosen, where, path));
  /**
   * Makes a desk of this name in the folder that the session started in, or finds the one there already, and the session
   * takes it up.
   * @param {SessionPlace} where
   * @param {string} [name] - is that of the session's workspace unless given, else that of the folder
   * @returns {Promise<string | undefined>} — the desk's file; undefined where that folder is not known, or is gone from the
   *   disk
   */
  const makeDesk = async (where, name) => {
    if (where.startedIn === undefined || !(await isFolder(where.startedIn))) return undefined;
    const called = name ?? where.workspace ?? basename(where.startedIn);
    const path = deskPathIn(where.startedIn, called);
    await files.make(path, called);
    await takeUp(where, path);
    return path;
  };

  /** @param {string} sessionId @returns {Promise<Desk | undefined>} */
  const deskOf = async (sessionId) => {
    const where = await place(sessionId);
    return where === undefined ? undefined : atDesk(where, async (path) => (path === undefined ? undefined : files.read(path)));
  };
  /**
   * Changes the session's desk: the one it is at, else a new one.
   * @param {SessionPlace} where
   * @param {(desk: Desk) => Desk} change
   * @returns {Promise<Desk | undefined>} — the desk as changed; undefined where the session has none and no folder to make
   *   one in
   */
  const changeDesk = async (where, change) => {
    const changed = await atDesk(where, async (path) => (path === undefined ? undefined : files.change(path, change)));
    if (changed !== undefined || (await makeDesk(where)) === undefined) return changed;
    return changeDesk(where, change);
  };
  /**
   * Changes the notes of a desk, and keeps the change among its steps.
   * @param {NoteChange} change
   * @returns {(desk: Desk) => Desk}
   */
  const withNotesChanged = (change) => (desk) => {
    const notes = changeNotes(desk.notes, change);
    const step = stepOf(desk.notes, notes, change, { id: randomUUID(), at: new Date().toISOString() });
    return { ...desk, notes, history: step === undefined ? desk.history : recordStep(desk.history, step, limit) };
  };

  return {
    /**
     * Desks chosen elsewhere — by the notes moved onto desks — taken up where nothing is chosen yet: a choice made here
     * stays as it is.
     * @param {Chosen} more
     */
    adopt: (more) =>
      choices.change((chosen) => ({
        workspaces: { ...more.workspaces, ...chosen.workspaces },
        folders: { ...more.folders, ...chosen.folders },
        recent: [...new Set([...chosen.recent, ...more.recent])],
      })),
    /**
     * Tells the session's desk, and those it can take up: this one, those in its folder and the folders above, and those
     * taken up lately.
     * @param {string} sessionId
     * @returns {Promise<import('../public/model/desks.js').DeskState>}
     */
    async state(sessionId) {
      const where = await place(sessionId);
      const state = where === undefined ? undefined : await atDesk(where, async (at, chosen) => {
        const around = where.startedIn === undefined ? [] : (await Promise.all(upward(where.startedIn).map((folder) => files.inFolder(folder)))).flat();
        const forWorkspace = where.workspace === undefined ? undefined : chosen.workspaces[where.workspace];
        const paths = await distinct([at, forWorkspace, ...around, ...chosen.recent].filter((path) => path !== undefined));
        const offered = (await Promise.all(paths.map(refOf))).filter((ref) => ref !== undefined);
        const current = offered.find((desk) => desk.path === at);
        return at !== undefined && current === undefined ? undefined : { current, offered };
      });
      return state ?? { current: undefined, offered: [] };
    },
    /** @param {string} sessionId @returns {Promise<readonly Note[]>} */
    notes: async (sessionId) => (await deskOf(sessionId))?.notes ?? [],
    /** @param {string} sessionId @returns {Promise<readonly NoteStep[]>} */
    history: async (sessionId) => (await deskOf(sessionId))?.history ?? [],
    /** @param {string} sessionId @returns {Promise<readonly Pin[]>} */
    pins: async (sessionId) => (await deskOf(sessionId))?.pins ?? [],
    /**
     * @param {string} sessionId @param {NoteChange} change
     * @returns {Promise<readonly Note[] | undefined>} — none where the session has no desk and no folder to make one in
     */
    async changeNotes(sessionId, change) {
      const where = await place(sessionId);
      return where === undefined ? undefined : (await changeDesk(where, withNotesChanged(change)))?.notes;
    },
    /**
     * @param {string} sessionId @param {PinChange} change
     * @returns {Promise<readonly Pin[] | undefined>} — none where the session has no desk and no folder to make one in
     */
    async changePins(sessionId, change) {
      const where = await place(sessionId);
      return where === undefined ? undefined : (await changeDesk(where, (desk) => ({ ...desk, pins: changePins(desk.pins, change) })))?.pins;
    },
    /**
     * A desk taken up by the session — its workspace, else its folder.
     * @param {string} sessionId @param {string} path
     * @returns {Promise<DeskRef | undefined>} — none where there is no such desk
     */
    async choose(sessionId, path) {
      const where = await place(sessionId);
      const ref = await refOf(path);
      if (where === undefined || ref === undefined) return undefined;
      await takeUp(where, path);
      return ref;
    },
    /**
     * A new desk of this name in the folder the session started in — one of the name there already taken up instead —
     * taken up by the session.
     * @param {string} sessionId @param {string} name
     * @returns {Promise<DeskRef | undefined>} — none where the session's folder is not known, or is gone from the disk
     */
    async create(sessionId, name) {
      const where = await place(sessionId);
      const path = where === undefined ? undefined : await makeDesk(where, name);
      return path === undefined ? undefined : refOf(path);
    },
    /**
     * Puts the session's desk in another folder. It stays the desk of whatever it is chosen for. The session takes it up: it
     * may only have found the desk in the folder, and would not find it at the new place.
     * @param {string} sessionId @param {string} folder
     * @returns {Promise<DeskMove>}
     */
    async move(sessionId, folder) {
      const where = await place(sessionId);
      const moved = where === undefined ? undefined : await atDesk(where, async (path) =>
        path === undefined ? undefined : files.move(path, folder, (from, to) => choices.change((chosen) => withDeskMoved(withTakenUp(chosen, where, from), from, to))),
      );
      return moved ?? { ok: false, error: 'no-desk' };
    },
    /**
     * Puts a note of the session's desk on another one. It is there before it goes from here, so nothing is lost on the way.
     * @param {string} sessionId @param {string} noteId @param {string} to — the other desk's file
     * @returns {Promise<readonly Note[] | undefined>} — the notes left; none where there is no such note or desk
     */
    async moveNote(sessionId, noteId, to) {
      const where = await place(sessionId);
      if (where === undefined) return undefined;
      const from = await atDesk(where, async (path) => {
        if (path === undefined) return undefined;
        const desk = await files.read(path);
        return desk === undefined ? undefined : { path, note: desk.notes.find((one) => one.id === noteId) };
      });
      if (from?.note === undefined || (await fileBehind(from.path)) === (await fileBehind(to))) return undefined;
      if ((await files.change(to, withNotesChanged({ action: 'add', note: from.note }))) === undefined) return undefined;
      return (await changeDesk(where, withNotesChanged({ action: 'remove', id: noteId })))?.notes;
    },
  };
}

/**
 * Chooses a desk for a session: for its workspace, else for its folder. The desk is the latest of those taken up.
 * @param {Chosen} chosen
 * @param {SessionPlace} where
 * @param {string} path
 * @returns {Chosen}
 */
function withTakenUp(chosen, { workspace, startedIn }, path) {
  return {
    workspaces: workspace === undefined ? chosen.workspaces : { ...chosen.workspaces, [workspace]: path },
    folders: workspace !== undefined || startedIn === undefined ? chosen.folders : { ...chosen.folders, [folderKey(startedIn)]: path },
    recent: [path, ...chosen.recent.filter((one) => one !== path)].slice(0, keptRecent),
  };
}

/**
 * Puts the new place of a desk wherever the old one is chosen.
 * @param {Chosen} chosen
 * @param {string} from
 * @param {string} to
 * @returns {Chosen}
 */
function withDeskMoved(chosen, from, to) {
  /** @param {string} path */
  const now = (path) => (path === from ? to : path);
  /** @param {Readonly<Record<string, string>>} paths */
  const nowAll = (paths) => Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, now(path)]));
  return { workspaces: nowAll(chosen.workspaces), folders: nowAll(chosen.folders), recent: chosen.recent.map(now) };
}

/**
 * Tells each desk once, by the first of the paths that lead to it: a link may lead to its folder as well.
 * @param {readonly string[]} paths
 * @returns {Promise<readonly string[]>}
 */
async function distinct(paths) {
  /** @type {Map<string, string>} */
  const byFile = new Map();
  for (const path of paths) {
    const file = await fileBehind(path);
    if (!byFile.has(file)) byFile.set(file, path);
  }
  return [...byFile.values()];
}

/**
 * Whether a folder is there on the disk: a desk is not made where one is gone, to make the folder again.
 * @param {string} folder
 */
function isFolder(folder) {
  return stat(folder).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

/**
 * A folder and the folders above it, up to its root.
 * @param {string} folder
 * @returns {string[]}
 */
function upward(folder) {
  const { root } = parse(folder);
  /** @type {string[]} */
  const folders = [];
  for (let at = folder; ; at = dirname(at)) {
    folders.push(at);
    if (at === root || dirname(at) === at) return folders;
  }
}

/**
 * @param {unknown} json
 * @returns {Chosen | undefined}
 */
function chosenIn(json) {
  if (!isRecord(json)) return undefined;
  const recent = Array.isArray(json.recent) ? json.recent.filter((path) => typeof path === 'string') : [];
  return { workspaces: recordOf(json.workspaces, text) ?? {}, folders: recordOf(json.folders, text) ?? {}, recent };
}
