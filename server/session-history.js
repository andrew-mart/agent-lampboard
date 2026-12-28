// @ts-check
// The history of where sessions ran in herdr. The viewer keeps every session it sees in a pane, with its workspace, its tab
// and the names the tab had before, the terminal that tells the tab from others, its folder, and when it was seen. A session
// that is in no pane any more is closed. It stays to be found by all that, and to be opened there again.
//
// The conversations of a tab are the sessions of its terminal: /clear, /resume or a new claude started them there one after
// another. When one of them is resumed in a new tab, the closed tab is opened again, and the others come along.
import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '../public/model/narrow.js';
import { parseHistory } from '../public/model/history.js';
import { createStateFile } from './state-file.js';

/**
 * @typedef {import('../public/model/history.js').History} History
 * @typedef {import('../public/model/history.js').Place} Place
 */

/**
 * A session in a herdr pane now.
 * @typedef {object} Running
 * @property {string} session
 * @property {string} workspace
 * @property {boolean} [claudeGpt] - tells whether its Claude Code answers through GPT; it is missing while that is not known
 * @property {string | undefined} tab - names the tab of its pane, where herdr tells it
 * @property {string | undefined} terminal - is the pane's
 * @property {string | undefined} folder
 */

/** How often the last sightings of running sessions are written down. */
const sightingsWriteMs = 60_000;

/**
 * The history is read from its file once and then kept here: the viewer looks at herdr every few seconds, and the file of a
 * year's sessions is large.
 * @param {string} file
 * @param {{ startsOver: boolean }} kind — is told in state-file.js
 */
export function createSessionHistory(file, { startsOver }) {
  /** @type {import('./state-file.js').StateFile<History>} */
  const kept = createStateFile(file, { what: 'session history', empty: {}, parse: (json) => (isRecord(json) ? parseHistory(json) : undefined), startsOver });
  /** The sessions that the file held when it was read or written last, and those seen since. @type {History} */
  let known = {};
  let isRead = false;
  /** There is news that could not be written. It is tried again at the next look. */
  let isBehind = false;
  /** When the history was read or written last, ms. */
  let writtenAt = 0;

  /** @returns {Promise<History>} */
  const all = async () => {
    if (!isRead) {
      const held = await kept.read().catch(() => undefined); // in trouble it is read again at the next look
      if (held !== undefined) {
        known = merged(held, known);
        isRead = true;
        writtenAt = Date.now();
      }
    }
    return known;
  };

  return {
    all,
    /**
     * Remembers where the sessions run that herdr shows now.
     * @param {readonly Running[]} running
     */
    async saw(running) {
      const now = Date.now();
      const { history, changed } = observed(await all(), running, now);
      known = history;
      const isNews = changed || isBehind;
      // The last sightings are written now and then, so that a session closed while no viewer runs keeps a time near it.
      // The clock may have been set back since
      if (!isNews && (running.length === 0 || Math.abs(now - writtenAt) < sightingsWriteMs)) return;
      writtenAt = now;
      const written = await kept.tryChange((held) => merged(held, known));
      isBehind = isNews && written === undefined;
      if (written !== undefined) known = merged(written, known);
    },
  };
}

/**
 * Makes one history of what the file holds and what this viewer knows. The file may hold more, for another viewer writes to
 * it too, or it could not be read before.
 *
 * What this viewer knows is from its look just now, so whether a session runs is told by that alone. Where a closed one was
 * is told by the viewer that saw it last. The times say nothing of one that runs: the clock may have been set back since the
 * file was written.
 * @param {History} held
 * @param {History} known
 * @returns {History}
 */
function merged(held, known) {
  /** @type {Record<string, Place>} */
  const all = { ...held, ...known };
  for (const [session, ours] of Object.entries(known)) {
    const theirs = held[session];
    if (theirs === undefined) continue;
    const isTheirsLater = !ours.open && (theirs.lastSeen ?? 0) > (ours.lastSeen ?? 0);
    all[session] = { ...(isTheirsLater ? withKnownBefore(theirs, ours) : withKnownBefore(ours, theirs)), open: ours.open };
  }
  return all;
}

/**
 * Adds to a session's place, as it was seen last, what was known of the session before.
 * @param {Place} last
 * @param {Place} before
 * @returns {Place}
 */
function withKnownBefore(last, before) {
  const names = last.tab === undefined ? before.earlierTabs : withEarlierName(before.earlierTabs, before.tab, last.tab);
  const claudeGpt = last.claudeGpt ?? before.claudeGpt;
  return {
    ...last,
    ...(claudeGpt === undefined ? {} : { claudeGpt }),
    tab: last.tab ?? before.tab,
    earlierTabs: [...new Set([...names, ...last.earlierTabs])],
    terminal: last.terminal ?? before.terminal,
    folder: last.folder ?? before.folder,
    firstSeen: before.firstSeen ?? last.firstSeen,
    note: last.note ?? before.note,
  };
}

/**
 * The history after a look at herdr.
 * @param {History} history
 * @param {readonly Running[]} running
 * @param {number} now
 * @returns {{ history: History, changed: boolean }} — changed tells of more than the last sightings of running sessions
 */
function observed(history, running, now) {
  const reopened = reopenedTabs(history, running);
  /** @type {Record<string, Place>} */
  const next = Object.fromEntries(Object.entries(history).map(([session, place]) => [session, movedFrom(place, reopened)]));
  let changed = reopened.size > 0;
  for (const { session, ...seen } of running) {
    const before = next[session];
    /** @type {Place} */
    const seenNow = { ...seen, earlierTabs: [], firstSeen: now, lastSeen: now, open: true, note: undefined };
    const place = before === undefined ? seenNow : withKnownBefore(seenNow, before);
    changed ||= !isDeepStrictEqual({ ...before, lastSeen: now }, place);
    next[session] = place;
  }
  const runningNow = new Set(running.map(({ session }) => session));
  for (const [session, place] of Object.entries(next)) {
    if (!place.open || runningNow.has(session)) continue;
    next[session] = { ...place, open: false };
    changed = true;
  }
  return { history: next, changed };
}

/**
 * The closed tabs that are opened again: a conversation is seen in another tab than its own, and none runs in its own now.
 * @param {History} history
 * @param {readonly Running[]} running
 * @returns {ReadonlyMap<string, string>} — the terminal of the tab it is in now, by that of the closed one
 */
function reopenedTabs(history, running) {
  const runningIn = new Set(running.map(({ terminal }) => terminal));
  /** @type {Map<string, string>} */
  const reopened = new Map();
  for (const { session, terminal } of running) {
    const was = history[session]?.terminal;
    if (terminal !== undefined && was !== undefined && !runningIn.has(was)) reopened.set(was, terminal);
  }
  return reopened;
}

/**
 * Moves a conversation of a closed tab that is opened again to the tab it is in now.
 * @param {Place} place
 * @param {ReadonlyMap<string, string>} reopened
 * @returns {Place}
 */
function movedFrom(place, reopened) {
  const now = place.terminal === undefined ? undefined : reopened.get(place.terminal);
  return now === undefined ? place : { ...place, terminal: now };
}

/**
 * The names a tab had. The one it is losing joins them, unless it was only its number.
 * @param {readonly string[]} earlier
 * @param {string | undefined} was
 * @param {string} now
 */
function withEarlierName(earlier, was, now) {
  return was === undefined || was === now || /^\d+$/.test(was) || earlier.includes(was) ? earlier : [...earlier, was];
}
