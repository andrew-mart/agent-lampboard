// @ts-check
// The work trees of git that a session works in: those that its agent's tools touched, by the session's transcript, the last time of
// each. A session may run in one folder and work in others all along: it made a tree of its own there, or sets others to work in them.
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { isRecord, text } from '../public/model/narrow.js';
import { folderKey } from './folders.js';
import { formats } from './formats.js';
import { aboutWorkTree, createWorkTreeFinder } from './git.js';
import { openJoined } from './joined.js';
import { pathsNamed } from './named-paths.js';
import { eachLine, parseLine, placeAt, stillHolds } from './tail.js';

/**
 * @typedef {import('./joined.js').TranscriptFile} TranscriptFile
 * @typedef {import('./git.js').WorkTreeFacts} WorkTreeFacts
 * @typedef {import('../public/model/work-trees.js').WorkTree} WorkTree
 */

/**
 * A work tree as a session has touched it.
 * @typedef {object} TouchedTree
 * @property {string} folder Its top one, where it really is.
 * @property {number} at When a tool touched it last, in ms.
 * @property {boolean} isEdited Files in it were edited by the agent's own tools for that, not by a command.
 */

/**
 * A transcript, as far as it was looked through.
 * @typedef {object} Followed
 * @property {import('./tail.js').Place | undefined} place None before the first look.
 * @property {import('./formats.js').Reading} reading
 * @property {string} layout The files that it was read from.
 * @property {Map<string, TouchedTree>} trees By folderKey.
 * @property {Promise<unknown>} queue It settles once the looks before are over: they go one after another.
 */

/** Of a transcript seen for the first time this much is looked through, from its end: it takes under a second, and is a day of hard work. */
const lookedThroughAtMost = 16 * 1024 * 1024;
/** So many transcripts are followed. One asked about longer ago is looked through anew. */
const followedAtMost = 100;
/** So many work trees are offered: beyond them nobody looks for one in a list. */
const offeredAtMost = 8;

/**
 * @param {object} deps
 * @param {(session: string) => Promise<TranscriptFile | undefined>} deps.find It finds a session's transcript.
 * @param {number} [deps.lookedThrough]
 * @param {import('./named-paths.js').OfComputer} [deps.computer]
 */
export function createWorkTrees({ find, lookedThrough = lookedThroughAtMost, computer = { platform: process.platform, home: homedir() } }) {
  /** In the order of use, the one asked about longest ago first. @type {Map<string, Followed>} */
  const followed = new Map();

  /** @param {TranscriptFile} file */
  const stateOf = ({ agent, parts }) => {
    const key = parts[0].path;
    const state = followed.get(key) ?? { ...unread(agent), layout: '', queue: Promise.resolve() };
    followed.delete(key);
    followed.set(key, state);
    for (const [oldest] of followed) {
      if (followed.size <= followedAtMost) break;
      followed.delete(oldest);
    }
    return state;
  };

  /** @param {TranscriptFile} file @param {Followed} state */
  const lookOn = async ({ agent, parts }, state) => {
    const joined = await openJoined(parts);
    try {
      const layout = JSON.stringify(parts);
      if (state.place === undefined || layout !== state.layout || !(await stillHolds(joined, state.place))) Object.assign(state, unread(agent), { layout });
      /** @type {Map<string, { at: number, isEdit: boolean }>} */
      const named = new Map();
      state.place = await eachLine(joined, { from: state.place ?? placeAt(Math.max(0, joined.size - lookedThrough)), to: joined.size }, (line) => {
        for (const record of state.reading.translate(parseLine(line))) noteNamed(named, record);
      });
      await noteTrees(state.trees, named);
    } finally {
      await joined.close();
    }
  };

  /** @param {Map<string, { at: number, isEdit: boolean }>} named @param {unknown} record */
  const noteNamed = (named, record) => {
    const at = isRecord(record) ? Date.parse(text(record.timestamp) ?? '') : Number.NaN;
    if (Number.isNaN(at)) return;
    for (const { path, isEdit } of pathsNamed(record, computer)) {
      const before = named.get(path);
      named.set(path, { at: Math.max(at, before?.at ?? 0), isEdit: isEdit || before?.isEdit === true });
    }
  };

  return {
    /**
     * @param {string} session
     * @returns {Promise<readonly TouchedTree[]>} The one touched last first; none for a session with no transcript.
     */
    async touchedBy(session) {
      const file = await find(session);
      if (file === undefined) return [];
      const state = stateOf(file);
      const look = state.queue.then(() => lookOn(file, state));
      state.queue = look.catch(() => undefined);
      // a transcript that is being moved this very moment is looked at the next time
      await state.queue;
      return [...state.trees.values()].toSorted((one, other) => other.at - one.at);
    },
  };
}

/** @param {TranscriptFile['agent']} agent @returns {Pick<Followed, 'place' | 'reading' | 'trees'>} */
function unread(agent) {
  return { place: undefined, reading: formats[agent].reading(), trees: new Map() };
}

/** A work tree's top folder where it really is: a link that leads to the tree is no other one. @param {string} top */
async function realTop(top) {
  return realpath(top).catch(() => top);
}

/** @param {Map<string, TouchedTree>} trees @param {ReadonlyMap<string, { at: number, isEdit: boolean }>} named — by their paths */
async function noteTrees(trees, named) {
  // the folders above are the same for most of them: each is looked at once
  const workTreeOf = createWorkTreeFinder();
  const found = await Promise.all([...named].map(async ([path, touch]) => ({ ...touch, top: await workTreeOf(resolve(path)) })));
  /** Where the top folders found really are, each looked for once. @type {Map<string, string>} */
  const real = new Map();
  for (const { top, at, isEdit } of found) {
    if (top === undefined) continue;
    const folder = real.get(top) ?? (await realTop(top));
    real.set(top, folder);
    const key = folderKey(folder);
    const before = trees.get(key);
    trees.set(key, { folder, at: Math.max(at, before?.at ?? 0), isEdited: isEdit || before?.isEdited === true });
  }
}

/**
 * The work trees to choose from beside a session, the one to begin with first: where it runs, if a branch of its own is there; those
 * that it touched, the last one first; where it runs, though on the main branch; those pinned. A tree on the main branch is where one
 * looks things up: it is told only if the session runs there, or its agent edited files there.
 * @param {object} known
 * @param {string | undefined} known.own — the top folder of the one that the session runs in
 * @param {readonly TouchedTree[]} known.touched — by the session
 * @param {readonly string[]} known.pinned — top folders, too
 * @param {(folder: string) => Promise<WorkTreeFacts | undefined>} [about] - none: it is not there any more
 * @returns {Promise<readonly WorkTree[]>}
 */
export async function workTreesOffered({ own, touched, pinned }, about = aboutWorkTree) {
  const candidates = [
    ...(own === undefined ? [] : [{ folder: own, at: undefined, isOwn: true, isTouched: false, isEdited: false }]),
    ...touched.map(({ folder, at, isEdited }) => ({ folder, at, isOwn: false, isTouched: true, isEdited })),
    ...pinned.map((folder) => ({ folder, at: undefined, isOwn: false, isTouched: false, isEdited: false })),
  ];
  /** Each once, with all that is known of it. @type {Map<string, typeof candidates[number]>} */
  const byFolder = new Map();
  for (const [key, one] of await Promise.all(candidates.map(async (one) => /** @type {const} */ ([folderKey(await realTop(one.folder)), one])))) {
    const before = byFolder.get(key);
    byFolder.set(key, before === undefined ? one : { ...before, at: before.at ?? one.at, isTouched: before.isTouched || one.isTouched, isEdited: before.isEdited || one.isEdited });
  }
  const told = await Promise.all([...byFolder.values()].map(async (one) => ({ ...one, facts: await about(one.folder) })));
  const ranked = told.flatMap(({ folder, at, isOwn, isTouched, isEdited, facts }) => {
    if (facts === undefined) return [];
    const { branch, repository } = facts;
    const isOfItsOwn = branch !== undefined && !facts.isMain;
    const rank = isOfItsOwn ? (isOwn ? 0 : isTouched ? 1 : 3) : isOwn ? 2 : isEdited ? 4 : undefined;
    return rank === undefined ? [] : [{ rank, tree: { folder, branch, repository, isOwn, at } }];
  });
  // sorted by rank alone: in each they stand as they came, the last touched first
  return ranked.toSorted((one, other) => one.rank - other.rank).slice(0, offeredAtMost).map(({ tree }) => tree);
}
