// @ts-check
// The copies of the sessions' feeds that the browser keeps: a session opened later shows at once, and can be read out of reach
// of the viewer. A session whose feed goes on in the page saves its own. Those of the other sessions worked on lately, never
// opened in this browser too, are brought up to date in the background now and then, each in turn: what came since its token
// alone, or the latest entries of one with no copy yet, is asked for over the page's stream, kept with the viewer's new token,
// and the feed let go of. A copy the viewer finds out of step is kept with no token: next time it comes whole.
import { createFeedCopy } from '../model/feed-copy.js';
import { keptEntries, lastActivityOf, sessionsToSave } from '../model/offline.js';

/** Not until this long after the page was opened: the session opened then has the link to itself. */
const afterOpeningMs = 30_000;
/** So many of the sessions worked on last, within so long, are brought up to date. */
const which = { limit: 8, withinMs: 3 * 24 * 3600_000 };
/** How many of its latest entries a session with no copy is asked for. */
const tail = 800;
/** How long the viewer is given to send what came of a session. */
const waitMs = 30_000;

/**
 * @typedef {import('./offline-store.js').SavedFeed} SavedFeed
 * @typedef {Pick<import('./offline-store.js').OfflineStore, 'readFeed' | 'saveFeed' | 'marks'>} FeedStore
 * @typedef {Pick<import('../model/session-list.js').SessionInfo, 'id' | 'kind' | 'activeAt'>} Listed
 */

/**
 * @typedef {'kept' | 'out-of-step' | 'missing' | 'no-answer'} CatchUp — kept: brought up to date; out-of-step: kept
 *   with no token to go on from; missing: the session has no transcript; no-answer: the viewer did not send it in time
 */

/**
 * @param {{
 *   open: import('./session-view.js').OpenFeed,
 *   store: FeedStore,
 *   everyMs: number,
 *   tell: (told: { saved: ReadonlyMap<string, unknown> }) => void,
 * }} parts — open: a session's feed over the page's stream; store: where the copies are kept; everyMs: they are brought up to
 *   date this often at most; tell: the page is told which sessions have a copy, now and as that changes
 */
export function createFeedKeeper({ open, store, everyMs, tell }) {
  const openedAt = Date.now();
  /** @type {number | undefined} */
  let lastRoundAt;
  let isAtWork = false;

  const tellCopies = async () => tell({ saved: await store.marks() });
  void tellCopies();

  /** @param {string} id @param {SavedFeed} feed */
  const save = async (id, feed) => {
    await store.saveFeed(id, feed);
    await tellCopies();
  };

  /** @param {string} id @returns {Promise<CatchUp>} */
  const catchUp = async (id) => {
    const saved = await store.readFeed(id);
    const copy = createFeedCopy(saved?.token === undefined ? undefined : { entries: saved.entries, earlier: saved.earlier, token: saved.token });
    const feed = open({ session: id, tail, from: () => copy.goOnFrom() });
    /** @type {CatchUp} */
    const outcome = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve('no-answer'), waitMs);
      /** @param {CatchUp} how */
      const done = (how) => {
        clearTimeout(timer);
        resolve(how);
      };
      for (const event of ['reset', 'earlier', 'entries', 'cursor']) {
        feed.on(event, (data) => {
          if (copy.take(event, data) === 'out-of-step') done('out-of-step');
        });
      }
      feed.on('ready', () => done('kept'));
      feed.on('missing', () => done('missing'));
    });
    feed.close();
    if (outcome === 'kept') {
      const { entries, earlier, token } = copy.kept(keptEntries);
      if (entries.length > 0) await save(id, { entries: [...entries], earlier, token, lastActivity: lastActivityOf(entries), savedAt: Date.now() });
    }
    // out of step: the copy as it was, with no token — next time the session comes whole
    if (outcome === 'out-of-step' && saved !== undefined) await save(id, { ...saved, token: undefined, savedAt: Date.now() });
    return outcome;
  };

  const isDue = () => {
    const now = Date.now();
    return now - openedAt >= afterOpeningMs && (lastRoundAt === undefined || now - lastRoundAt >= everyMs);
  };

  return {
    /** @param {string} id — a session @returns {Promise<SavedFeed | undefined>} — its copy */
    read: (id) => store.readFeed(id),
    save,
    /**
     * Brings the copies that miss something up to date, unless that was done lately or is under way.
     * @param {readonly Listed[]} sessions — those the viewer lists
     * @param {(id: string) => boolean} goesOn — whether a session's feed goes on in the page
     */
    async keepUp(sessions, goesOn) {
      if (isAtWork || !isDue()) return;
      lastRoundAt = Date.now();
      isAtWork = true;
      try {
        for (const id of sessionsToSave(sessions, await store.marks(), { now: Date.now(), ...which })) {
          if (goesOn(id)) continue;
          if ((await catchUp(id)) === 'no-answer') break;
        }
        // other windows of the browser save copies too
        await tellCopies();
      } finally {
        isAtWork = false;
      }
    },
  };
}
