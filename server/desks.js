// @ts-check
// The desks sessions work at (desk-files.js): which one is a session's, made and chosen from the page, moved, and what is
// on it. A herdr workspace has the desk chosen for it: all its sessions are at it, wherever each started. A session with
// none chosen for its workspace — or with no workspace — is at the desk chosen for the folder it started in or a folder
// above, else at a desk found in the .desks of that folder or one above, the nearest. The first note or file pinned
// where there is none makes one: in the folder the session started in, named after its workspace, else after the folder.
// Which desk is chosen for what is kept on this computer: { workspaces: { <label>: <desk> }, folders: { <folder>: <desk> },
// recent: [<desk>, …], moved: { <where a desk was>: <desk> } }.
//
// A page names the desk that it showed as something was changed there, or asked for: it may be heard late, and its session be
// at another desk by then.
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, parse } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isRecord, recordOf, text } from '../public/model/narrow.js';
import { changePins } from '../public/model/pins.js';
import { deskFolder, deskPathIn, withNoteChange } from './desk-files.js';
import { folderKey, withOlderKeysOf } from './folders.js';
import { formats } from './formats.js';
import { createStateFile, fileBehind, inTrouble } from './state-file.js';

/**
 * @typedef {import('../public/model/notes.js').Note} Note
 * @typedef {import('../public/model/notes.js').NoteChange} NoteChange
 * @typedef {import('../public/model/pins.js').PinChange} PinChange
 * @typedef {import('./desk-files.js').Desk} Desk
 * @typedef {import('./desk-files.js').DeskFiles} DeskFiles
 * @typedef {{ startedIn: string | undefined, workspace: string | undefined }} SessionPlace — the folder a session started
 *   in, and the herdr workspace it runs or ran in: none of each when it is not known
 * @typedef {import('../public/model/desks.js').DeskRef} DeskRef
 * @typedef {{ path: string | undefined, was?: readonly string[] }} DeskPlace — the desk's file, none where a session has no desk; was:
 *   the files where it was before it was moved, by one of which a page may know it still
 * @typedef {DeskPlace & Pick<Desk, 'notes' | 'pins' | 'history'>} DeskShown — what is on a session's desk, nothing where it has none
 * @typedef {DeskPlace & { why: string }} DeskUnread — a session's desk whose file cannot be read, and why
 * @typedef {{ ok: true, path: string } | { ok: false, error: 'exists' | 'no-desk' }} DeskMove
 * @typedef {{ workspaces: Readonly<Record<string, string>>, folders: Readonly<Record<string, string>>, recent: readonly string[], moved: Readonly<Record<string, string>> }} Chosen
 *   — moved: where the desks are that were moved from the page, by the places where they were
 * @typedef {ReturnType<typeof createDesks>} Desks
 */

/** How many desks taken up lately are offered among the others. */
const keptRecent = 20;
/** @type {DeskShown} */
const noDesk = { path: undefined, notes: [], pins: [], history: [] };
/** @type {DeskMove} */
const noSuchDesk = { ok: false, error: 'no-desk' };

/**
 * The folder a session's work is in, for its desk.
 * @param {{ agent: import('../public/model/composer.js').Agent, cwd: string | undefined, startedIn: string | undefined }} session
 */
export function workFolderOf({ agent, cwd, startedIn }) {
  return formats[agent].worksWhereItRuns ? cwd : startedIn;
}

/**
 * @param {{ registry: string, files: DeskFiles, place: (sessionId: string) => Promise<SessionPlace | undefined> }} deps
 *   — registry: the file of which desk is chosen for what; place: a session's, none for a session not known
 */
export function createDesks({ registry, files, place }) {
  /** @type {import('./state-file.js').StateFile<Chosen>} */
  const choices = createStateFile(registry, { what: 'desks chosen', empty: { workspaces: {}, folders: {}, recent: [], moved: {} }, parse: chosenIn, startsOver: false });
  /** @param {string} path @returns {Promise<DeskRef | undefined>} — none where there is no desk */
  const refOf = async (path) => {
    const told = await files.about(path);
    return told === undefined ? undefined : { path, folder: deskFolder(path), ...told };
  };

  /** @param {string} path */
  const isThere = async (path) => (await files.about(path)) !== undefined;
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
    const above = upward(startedIn);
    const forFolders = await withOlderKeysOf(chosen.folders, above);
    for (const folder of above) {
      const forFolder = forFolders[folderKey(folder)];
      if (forFolder !== undefined && (await isThere(forFolder))) return forFolder;
      for (const found of await files.inFolder(folder)) if (await isThere(found)) return found;
    }
    return undefined;
  };
  /** The desks in the folder that a session started in and the folders above, the nearest first. @param {SessionPlace} where */
  const inFoldersOf = async ({ startedIn }) =>
    startedIn === undefined ? [] : (await Promise.all(upward(startedIn).map((folder) => files.inFolder(folder)))).flat();
  /**
   * The desk that a page names, wherever it is now: one of those chosen here, or of those in the folders of its session. No
   * other file is touched for a page.
   * @param {string} named
   * @param {SessionPlace} where
   * @param {Chosen} chosen
   */
  const deskNamed = async (named, where, { workspaces, folders, recent, moved }) => {
    const known = [workspaces, folders, recent, moved].flatMap((paths) => Object.values(paths)).concat(await inFoldersOf(where));
    for (const path of [named, moved[named]]) {
      if (path !== undefined && known.includes(path) && (await isThere(path))) return path;
    }
    return undefined;
  };
  /**
   * A desk to do something at.
   * @typedef {object} Found
   * @property {string | undefined} path - is its file; undefined where the session has no desk
   * @property {string | undefined} own - is the file of the session's own desk
   * @property {boolean} isInstead - tells that it is the session's own in place of the one named, which is gone
   * @property {Chosen} chosen
   */
  /**
   * Does something at a desk: the one that a page names, for its session may have left that since; else the session's own.
   * When the desk is moved between its being found and that, it is looked for again.
   * @template Done
   * @param {{ where: SessionPlace, named?: string | undefined }} of
   * @param {(found: Found) => Promise<Done | undefined>} act — tells undefined when the desk is not there any more
   * @returns {Promise<Done | undefined>}
   */
  const atDesk = async ({ where, named }, act) => {
    for (;;) {
      const chosen = await choices.read();
      const own = await deskAt(where, chosen);
      const meant = named === undefined || named === own ? own : await deskNamed(named, where, chosen);
      const path = meant ?? own;
      // a desk moved while it was looked for may have been passed over
      if (!isDeepStrictEqual(await choices.read(), chosen)) continue;
      const done = await act({ path, own, isInstead: named !== undefined && meant === undefined, chosen });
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

  /**
   * Where a desk was before it was moved, but for a file in which another desk is by now.
   * @param {string} path
   * @param {Chosen} chosen
   * @returns {Promise<Pick<DeskPlace, 'was'>>}
   */
  const placesBefore = async (path, { moved }) => {
    /** @type {string[]} */
    const was = [];
    for (const [from, to] of Object.entries(moved)) if (to === path && !(await isThere(from))) was.push(from);
    return was.length === 0 ? {} : { was };
  };
  /**
   * What is on a desk, the one named or the session's own; nothing where there is none.
   * @template {object} Read
   * @param {{ where: SessionPlace, named?: string | undefined }} of
   * @param {(path: string) => Promise<Read | undefined>} read — tells undefined when the desk is not there any more
   */
  const toldAt = async (of, read) => {
    const told = await atDesk(of, async ({ path, chosen }) => {
      const desk = path === undefined ? undefined : await read(path);
      return path === undefined || desk === undefined ? undefined : { path, ...(await placesBefore(path, chosen)), ...desk };
    });
    return told ?? noDesk;
  };
  /**
   * The session's own desk, or why that cannot be read: what was done at another one is done.
   * @param {SessionPlace} where
   * @returns {Promise<DeskShown | DeskUnread>}
   */
  const ownOf = (where) => toldAt({ where }, (path) => files.read(path).catch(inTrouble((why) => ({ why }))));
  /**
   * Changes a desk: the one named, else the session's own, or a new one.
   * @param {{ where: SessionPlace, named: string | undefined }} of
   * @param {(desk: Desk, found: Pick<Found, 'isInstead'>) => Desk} change
   * @returns {Promise<DeskShown | DeskUnread | undefined>} — the session's own desk then, whichever was changed; undefined where it
   *   has none and no folder to make one in
   */
  const changeDesk = async ({ where, named }, change) => {
    const changed = await atDesk({ where, named }, async ({ path, own, isInstead, chosen }) => {
      const desk = path === undefined ? undefined : await files.change(path, (held) => change(held, { isInstead }));
      if (path === undefined || desk === undefined) return undefined;
      return { shown: path === own ? { path, ...(await placesBefore(path, chosen)), ...desk } : undefined };
    });
    if (changed !== undefined) return changed.shown ?? ownOf(where);
    return (await makeDesk(where)) === undefined ? undefined : changeDesk({ where, named }, change);
  };

  return {
    /**
     * Desks chosen elsewhere — by the notes moved onto desks — taken up where nothing is chosen yet: a choice made here
     * stays as it is.
     * @param {Omit<Chosen, 'moved'>} more
     */
    adopt: (more) =>
      choices.change((chosen) => ({
        ...chosen,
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
      const state = where === undefined ? undefined : await atDesk({ where }, async ({ path: at, chosen }) => {
        const forWorkspace = where.workspace === undefined ? undefined : chosen.workspaces[where.workspace];
        const paths = await distinct([at, forWorkspace, ...(await inFoldersOf(where)), ...chosen.recent].filter((path) => path !== undefined));
        const offered = (await Promise.all(paths.map(refOf))).filter((ref) => ref !== undefined);
        const current = offered.find((desk) => desk.path === at);
        if (at === undefined) return { current: undefined, offered };
        return current && { current, offered, ...(await placesBefore(at, chosen)) };
      });
      return state ?? { current: undefined, offered: [] };
    },
    /**
     * What is on a desk: the one that the page names, else the session's own.
     * @param {string} sessionId
     * @param {string} [named] - is the desk's file, as the page was told it
     * @returns {Promise<DeskShown>}
     */
    async at(sessionId, named) {
      const where = await place(sessionId);
      return where === undefined ? noDesk : toldAt({ where, named }, files.read);
    },
    /**
     * What is on the session's own desk, or why it cannot be read.
     * @param {string} sessionId
     */
    async own(sessionId) {
      const where = await place(sessionId);
      return where === undefined ? noDesk : ownOf(where);
    },
    /**
     * Changes the notes of a desk. Where the one that the change was made at is gone, it is made on the session's own: nobody's
     * words are lost with a desk.
     * @param {string} sessionId
     * @param {NoteChange} change
     * @param {string} [named] - is the file of the desk that the page showed as the change was made
     * @returns {Promise<DeskShown | DeskUnread | undefined>} — the session's own desk then; undefined where it has none and no folder
     *   to make one in
     */
    async changeNotes(sessionId, change, named) {
      const where = await place(sessionId);
      return where && changeDesk({ where, named }, (desk) => withNoteChange(desk, change));
    },
    /**
     * Changes the files pinned on a desk. With a desk that is gone its pins are gone as well: only what is pinned anew goes on
     * the session's own, which may have had the same file pinned all along.
     * @param {string} sessionId
     * @param {PinChange} change
     * @param {string} [named] - as for changeNotes
     * @returns {Promise<DeskShown | DeskUnread | undefined>} — as for changeNotes
     */
    async changePins(sessionId, change, named) {
      const where = await place(sessionId);
      return where && changeDesk({ where, named }, (desk, { isInstead }) => (isInstead && change.action !== 'add' ? desk : { ...desk, pins: changePins(desk.pins, change, homedir()) }));
    },
    /**
     * A desk taken up by the session — its workspace, else its folder. One that cannot be read is not.
     * @param {string} sessionId @param {string} path
     * @returns {Promise<DeskRef | undefined>} — none where there is no such desk
     */
    async choose(sessionId, path) {
      const where = await place(sessionId);
      if (where === undefined || (await files.read(path)) === undefined) return undefined;
      await takeUp(where, path);
      return refOf(path);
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
     * Puts a desk in another folder, the session's own or the one that the page shows. It stays the desk of whatever it is
     * chosen for. The session takes it up: it may only have found the desk in the folder, and would not find it at the new place.
     * @param {string} sessionId
     * @param {string} folder
     * @param {string} [named] - as for at
     * @returns {Promise<DeskMove>}
     */
    async move(sessionId, folder, named) {
      const where = await place(sessionId);
      const moved = where && (await atDesk({ where, named }, async ({ path, isInstead }) => {
        // no other desk goes in the place of one that is gone
        if (path === undefined || isInstead) return noSuchDesk;
        return files.move(path, folder, (from, to) => choices.change(async (chosen) => withDeskMoved(await withTakenUp(chosen, where, from), from, to)));
      }));
      return moved ?? noSuchDesk;
    },
    /**
     * Puts a note on another desk.
     * @param {string} sessionId
     * @param {string} noteId
     * @param {string} to - is the other desk's file
     * @param {string} [named] - is that of the desk the note is on, as for at
     * @returns {Promise<readonly Note[] | undefined>} — the notes left; none where there is no such note or desk
     */
    async moveNote(sessionId, noteId, to, named) {
      const where = await place(sessionId);
      const moved = where && (await atDesk({ where, named }, async ({ path }) => (path === undefined ? undefined : files.moveNote(path, noteId, to))));
      return moved?.left;
    },
  };
}

/**
 * Chooses a desk for a session: for its workspace, else for its folder. The desk is the latest of those taken up, and the one
 * left for it comes next: its sessions may go back to that, though it was taken up long before the others.
 * @param {Chosen} chosen
 * @param {SessionPlace} where
 * @param {string} path
 * @returns {Promise<Chosen>}
 */
async function withTakenUp(chosen, { workspace, startedIn }, path) {
  /** @param {string | undefined} left */
  const lately = (left) => [...new Set([path, left, ...chosen.recent])].filter((one) => one !== undefined).slice(0, keptRecent);
  if (workspace !== undefined) return { ...chosen, workspaces: { ...chosen.workspaces, [workspace]: path }, recent: lately(chosen.workspaces[workspace]) };
  if (startedIn === undefined) return { ...chosen, recent: lately(undefined) };
  const folder = folderKey(startedIn);
  const folders = await withOlderKeysOf(chosen.folders, [startedIn]);
  return { ...chosen, folders: { ...folders, [folder]: path }, recent: lately(folders[folder]) };
}

/**
 * Puts the new place of a desk wherever the old one is chosen, and leads there who knows the desk by the old one.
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
  return { workspaces: nowAll(chosen.workspaces), folders: nowAll(chosen.folders), recent: chosen.recent.map(now), moved: { ...nowAll(chosen.moved), [from]: to } };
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
  return { workspaces: recordOf(json.workspaces, text) ?? {}, folders: recordOf(json.folders, text) ?? {}, recent, moved: recordOf(json.moved, text) ?? {} };
}
