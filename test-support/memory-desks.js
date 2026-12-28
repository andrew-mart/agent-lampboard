// The desks sessions are at as a viewer in memory keeps them (memory-viewer.js), by the rules of server/desks.js: the notes,
// their history, and the files pinned on each. A session is at the desk taken up by its workspace, else by its folder or
// one over it, else at the nearest desk found there; the first note or file pinned where there is none makes one, named
// after its workspace, else after its folder. What the page did at a desk that it names is done there, though its session is
// at another one by then, or the desk was moved.
import { stepOf } from '../public/model/notes-history.js';
import { changeNotes, changesFrom, parseNoteChange } from '../public/model/notes.js';
import { changePins, parsePinChange, pinAsFound } from '../public/model/pins.js';
import { home, wholePath } from './memory-disk.js';
import { failed, notFound, ofSession, refusal, refusalWith } from './memory-line.js';

/**
 * @typedef {import('./memory-line.js').Asked} Asked
 * @typedef {import('./memory-line.js').Reply} Reply
 * @typedef {{ name: string, folder: string, notes?: readonly string[], pins?: readonly string[], isBroken?: boolean }} DeskKnown —
 *   notes: what is written in each; pins: the paths of the files, and of folders, those ending with a slash; isBroken: its file
 *   is no JSON until it is mended, and none of what is on it can be read or changed
 * @typedef {{
 *   path: string,
 *   name: string,
 *   folder: string,
 *   notes: readonly import('../public/model/notes.js').Note[],
 *   steps: readonly import('../public/model/notes-history.js').NoteStep[],
 *   pins: readonly import('../public/model/pins.js').Pin[],
 *   isBroken: boolean,
 * }} Desk — steps: the changes made of its notes, the latest first
 * @typedef {{ folder: string, workspace: string | undefined }} Place — the folder a session runs in, and its workspace
 */

const writtenAt = '2026-11-09T09:00:00.000Z';

/** The file of a desk cannot be read. */
class Trouble extends Error {}

/** @param {string} folder @param {string} name */
const fileOf = (folder, name) => `${folder}/.desks/${name}.json`;

/** @param {DeskKnown} known @returns {Desk} */
function deskOf({ name, folder, notes = [], pins = [], isBroken = false }) {
  return {
    path: fileOf(folder, name),
    name,
    folder,
    notes: notes.map((text, at) => ({ id: `${name}-${at}`, text, at: writtenAt, shown: 'panel' })),
    steps: [],
    pins: pins.map((path) => (path.endsWith('/') ? { path: path.slice(0, -1), at: writtenAt, kind: 'folder' } : { path, at: writtenAt })),
    isBroken,
  };
}

/** A desk's notes changed, the step kept. @param {Desk} desk @param {import('../public/model/notes.js').NoteChange} change */
function changeNotesOf(desk, change) {
  const notes = changeNotes(desk.notes, change);
  const step = stepOf(desk.notes, notes, change, { id: `${desk.name}-step-${desk.steps.length}`, at: writtenAt });
  if (step !== undefined) desk.steps = [step, ...desk.steps];
  desk.notes = notes;
}

/** A folder and those over it, the nearest first. @param {string} folder @returns {string[]} */
function upward(folder) {
  return folder === '' ? [] : [folder, ...upward(folder.slice(0, folder.lastIndexOf('/')))];
}

/**
 * @param {readonly DeskKnown[]} known
 * @param {{ placeOf: (session: string) => Place | undefined, disk: ReturnType<typeof import('./memory-disk.js').createMemoryDisk> }} computer
 *   — placeOf: where a session runs, none for one not known
 * @returns {{ replies: Record<string, Reply>, setBroken: (name: string, isBroken: boolean) => void }} — replies: those about desks,
 *   by the request; setBroken: whether the file of a desk can be read from now on
 */
export function createMemoryDesks(known, { placeOf, disk }) {
  /** @type {Desk[]} */
  const desks = [];
  /** @param {Desk} desk */
  const put = (desk) => {
    desks.push(desk);
    disk.makeFolder(`${desk.folder}/.desks`);
    return desk;
  };
  for (const one of known) put(deskOf(one));
  /** The desks taken up: by a workspace, by its name, and by a folder. @type {{ workspaces: Map<string, Desk>, folders: Map<string, Desk> }} */
  const taken = { workspaces: new Map(), folders: new Map() };
  /** Those taken up, the latest first. @type {readonly Desk[]} */
  let recent = [];
  /** The files pinned beside a session alone, by its id. @type {Map<string, Desk['pins']>} */
  const ownPins = new Map();

  /** @param {string} folder */
  const inFolder = (folder) => desks.filter((desk) => desk.folder === folder);
  /** @param {Place} place */
  const deskAt = ({ folder, workspace }) => {
    const ofWorkspace = workspace === undefined ? undefined : taken.workspaces.get(workspace);
    return ofWorkspace ?? upward(folder).flatMap((one) => taken.folders.get(one) ?? inFolder(one))[0];
  };
  /** @param {string} session */
  const at = (session) => {
    const place = placeOf(session);
    return place === undefined ? undefined : deskAt(place);
  };
  /** @param {Place} place @param {Desk} desk */
  const takeUp = ({ folder, workspace }, desk) => {
    if (workspace === undefined) taken.folders.set(folder, desk);
    else taken.workspaces.set(workspace, desk);
    recent = [desk, ...recent.filter((one) => one !== desk)];
  };
  /** The desk of that name in a folder, made if there is none. @param {string} folder @param {string} name */
  const named = (folder, name) => inFolder(folder).find((desk) => desk.name === name) ?? put(deskOf({ name, folder }));
  /** The desk of a session to change: made for one at none. @param {string} session */
  const toChange = (session) => {
    const place = placeOf(session);
    if (place === undefined) return undefined;
    const desk = deskAt(place) ?? named(place.folder, place.workspace ?? place.folder.slice(place.folder.lastIndexOf('/') + 1));
    if (deskAt(place) === undefined) takeUp(place, desk);
    return desk;
  };

  /** @param {unknown} path */
  const inFile = (path) => desks.find((desk) => desk.path === path);
  /** The desks that were moved, by the files where they were. @type {Map<unknown, Desk>} */
  const moved = new Map();
  /** The desk that the page shows, by the file it names, wherever it is now. @param {unknown} path */
  const byPath = (path) => inFile(path) ?? moved.get(path);

  /** Why a broken desk cannot be read. @param {Desk} desk */
  const troubleOf = ({ path }) => `Cannot read the desk in ${path}: it is not valid JSON; fix or remove the file`;
  /**
   * A desk to read or to change: in trouble with its file nothing more is done.
   * @template {Desk | undefined} Found
   * @param {Found} desk
   * @returns {Found}
   */
  const opened = (desk) => {
    if (desk?.isBroken) throw new Trouble(troubleOf(desk));
    return desk;
  };
  /** What the page is told of a desk besides what is on it. @param {Desk} desk */
  const told = (desk) => {
    const { path, name, folder } = desk;
    return desk.isBroken ? { path, name, folder, trouble: troubleOf(desk) } : { path, name, folder };
  };
  /** Where a desk was before it was moved, but for a file in which another desk is by now. @param {Desk | undefined} desk */
  const placesBefore = (desk) => {
    const was = [...moved.keys()].filter((path) => moved.get(path) === desk && inFile(path) === undefined);
    return was.length === 0 ? {} : { was };
  };
  /** @param {string} session */
  const state = (session) => {
    const place = placeOf(session);
    if (place === undefined) return { current: null, offered: [] };
    const current = deskAt(place);
    const offered = new Set([...(current === undefined ? [] : [current]), ...upward(place.folder).flatMap(inFolder), ...recent]);
    return { current: current === undefined ? null : told(current), ...placesBefore(current), offered: [...offered].map(told) };
  };
  /** @param {Desk | undefined} desk */
  const placeOfDesk = (desk) => ({ desk: desk?.path, ...placesBefore(desk) });
  /** The notes on the desk of a session, or why they cannot be read: what was done at another one is done. */
  /** @param {string} session @param {Asked['query']} query */
  const notesOf = (session, query) => {
    const desk = at(session);
    if (desk?.isBroken) return { ...placeOfDesk(desk), why: troubleOf(desk) };
    // a page loaded before they told their desk is told them alone
    return query.with === 'desk' ? { ...placeOfDesk(desk), notes: desk?.notes ?? [] } : (desk?.notes ?? []);
  };
  /** @param {string} session */
  const pinsOf = (session) => {
    const desk = at(session);
    const ofDesk = desk?.isBroken ? { why: troubleOf(desk) } : { folder: desk?.pins ?? [] };
    return { ...placeOfDesk(desk), home, ...ofDesk, session: ownPins.get(session) ?? [] };
  };
  /**
   * A reply about desks, which is another one in trouble with the file of one.
   * @param {(session: string, asked: Asked) => unknown} reply
   * @param {(session: string, trouble: Trouble) => unknown} [inTrouble]
   */
  const ofDesk = (reply, inTrouble = () => failed) =>
    ofSession((session, asked) => {
      try {
        return reply(session, asked);
      } catch (error) {
        if (!(error instanceof Trouble)) throw error;
        return inTrouble(session, error);
      }
    });
  /** A reply with what is on the desk of a session. Where nothing could be done, the page is told which one it is at all the same. */
  /** @param {(session: string, asked: Asked) => unknown} reply */
  const onDesk = (reply) => ofDesk(reply, (session, { message }) => refusalWith({ error: 'viewer-failed', ...placeOfDesk(at(session)), why: message }, 500));
  /** Puts a desk in another folder: why not, if it does not. @param {string} session @param {unknown} named @param {string} folder */
  const move = (session, named, folder) => {
    const to = wholePath(folder);
    const [place, desk, kind] = [placeOf(session), named === undefined ? at(session) : byPath(named), disk.kindAt(to)];
    if (!to.startsWith('/')) return refusal('not-absolute', 404);
    if (kind !== 'folder') return refusal(kind === undefined ? 'not-found' : 'not-a-folder', 404);
    if (place === undefined || desk === undefined) return refusal('no-desk', 404);
    if (inFolder(to).some(({ name }) => name === desk.name)) return refusal('exists', 409);
    moved.set(opened(desk).path, desk);
    desk.folder = to;
    desk.path = fileOf(to, desk.name);
    disk.makeFolder(`${to}/.desks`);
    takeUp(place, desk);
    return undefined;
  };

  /** @type {Record<string, Reply>} */
  const replies = {
    'GET /api/desk': ofSession(state),
    'POST /api/desk': ofDesk((session, { body: { action, path, name, folder } }) => {
      const place = placeOf(session);
      if (action === 'choose' && typeof path === 'string') {
        const chosen = inFile(path);
        if (place === undefined || chosen === undefined) return refusal('no-desk', 404);
        takeUp(place, opened(chosen));
      } else if (action === 'create' && typeof name === 'string') {
        if (place === undefined) return refusal('no-folder', 404);
        takeUp(place, named(place.folder, name));
      } else if (action === 'move' && typeof folder === 'string') {
        const refused = move(session, path, folder);
        if (refused !== undefined) return refused;
      } else return undefined;
      return { ok: true, ...state(session) };
    }),
    'GET /api/notes': onDesk((session, { query }) => {
      if (query.with !== 'desk') opened(at(session));
      return notesOf(session, query);
    }),
    'POST /api/notes': onDesk((session, { query, body }) => {
      const change = parseNoteChange(body.change);
      if (change === undefined) return undefined;
      const desk = opened(byPath(body.desk) ?? toChange(session));
      if (desk === undefined) return notFound;
      changeNotesOf(desk, change);
      return notesOf(session, query);
    }),
    'POST /api/notes/move': ofDesk((session, { body }) => {
      const from = opened(byPath(body.desk) ?? at(session));
      const to = inFile(body.to);
      const now = from?.notes.filter(({ id }) => id === body.id) ?? [];
      if (from === undefined || to === undefined || to === from) return notFound;
      for (const change of changesFrom(opened(to).notes, { before: [], now })) changeNotesOf(to, change);
      for (const { id } of now) changeNotesOf(from, { action: 'remove', id });
      // it may have been moved before
      return to.notes.some(({ id }) => id === body.id) ? from.notes : notFound;
    }),
    'GET /api/notes/history': ofDesk((session, { query }) => opened(byPath(query.desk) ?? at(session))?.steps ?? []),
    'GET /api/pins': ofSession(pinsOf),
    'POST /api/pins': onDesk((session, { body: { scope, desk: named, change: told } }) => {
      const change = parsePinChange(told);
      if (change === undefined || (scope !== 'folder' && scope !== 'session')) return undefined;
      const found = change.action === 'add' ? disk.kindAt(change.pin.path) : undefined;
      if (change.action === 'add' && found === undefined) {
        return wholePath(change.pin.path).startsWith('/') ? refusal('not-found', 404) : refusal('not-absolute', 400);
      }
      const made = change.action === 'add' && found !== undefined ? { ...change, pin: pinAsFound({ ...change.pin, path: wholePath(change.pin.path) }, found) } : change;
      if (scope === 'session') ownPins.set(session, changePins(ownPins.get(session) ?? [], made, home));
      else {
        const desk = opened(byPath(named) ?? toChange(session));
        if (desk === undefined) return notFound;
        desk.pins = changePins(desk.pins, made, home);
      }
      return pinsOf(session);
    }),
  };
  return {
    replies,
    setBroken(name, isBroken) {
      for (const desk of desks) if (desk.name === name) desk.isBroken = isBroken;
    },
  };
}
