// @ts-check
// The page's list of sessions kept up with the viewer's. What changed since the version the page has is all that is asked for:
// the whole list, of a thousand sessions, takes seconds over a slow link. The browser keeps a copy of it, with the version it
// is of: the next page shows it at once and goes on from there, and it can be read out of reach of the viewer.
import { isRecord, text } from '../model/narrow.js';
import { mergeSessions, parseSessions } from '../model/session-list.js';
import { answerOf } from './ask-viewer.js';
import { pollWhileShown } from './polling.js';

/**
 * @typedef {import('../model/session-list.js').SessionInfo} SessionInfo
 * @typedef {import('../model/session-list.js').ListCursor} ListCursor
 * @typedef {Pick<import('./offline-store.js').OfflineStore, 'readList' | 'saveList'>} SavedLists
 * @typedef {import('./page-state.js').Told} Told
 */

/**
 * What the viewer answers.
 * @typedef {object} Answer
 * @property {boolean} isWhole — it is the whole list, not what changed
 * @property {ListCursor} cursor
 * @property {readonly SessionInfo[]} sessions — all, or those that changed: one gone is not told of
 * @property {number} total — how many there are, changed or not
 * @property {string | null} build — of the page the viewer serves now
 */

const minuteNow = () => Math.floor(Date.now() / 60_000);

/**
 * @param {{
 *   page: import('./polling.js').PollingPage,
 *   everyMs: number,
 *   saved: SavedLists,
 *   tell: (told: Partial<Pick<Told, 'sessions' | 'minute' | 'isInReach' | 'build'>>) => void,
 *   caughtUp: () => void,
 * }} parts — everyMs: how long after an answer the viewer is asked again, unless it says that something changed; saved: the
 *   copy the browser keeps; tell: the page is told; caughtUp: the list is as the viewer has it now — something in it
 *   changed, or another minute came
 */
export function createListCatchUp({ page, everyMs, saved, tell, caughtUp }) {
  /** The list as the page has it. @type {readonly SessionInfo[]} */
  let sessions = [];
  /** Where that stands at the viewer: with none the whole list is asked for next. @type {ListCursor | undefined} */
  let cursor;
  /** Where the browser's copy does: with none the whole list is saved next. Nothing is while nothing changes. @type {ListCursor | undefined} */
  let savedCursor;
  /** The minute it was as the page was told last. */
  let minute = 0;

  /**
   * @param {import('./ask-viewer.js').Patience} patience
   * @param {string} [observed] - what the viewer read as it told of a change: it need not read anew for what changed
   * @returns {Promise<Answer | undefined>} — none: no answer, or that of a proxy in the viewer's place
   */
  const ask = (patience, observed) => {
    const from = cursor;
    const query = new URLSearchParams(from === undefined ? { since: '' } : { since: String(from.version), run: from.run });
    if (from !== undefined && observed !== undefined) query.set('observed', observed);
    return answerOf(`/api/sessions?${query}`, patience, async (response) => {
      const reply = response.ok ? await response.json() : undefined;
      if (!isRecord(reply) || typeof reply.version !== 'number' || typeof reply.total !== 'number') return undefined;
      // a viewer put back to a version before runs were told names none
      const run = text(reply.run) ?? '';
      const build = response.headers.get('x-viewer-build');
      // one started anew since cannot say what changed, and tells the whole list as well
      const isWhole = run !== from?.run;
      return { isWhole, cursor: { run, version: reply.version }, sessions: parseSessions(reply.sessions), total: reply.total, build };
    });
  };

  /** Out of the viewer's reach: a page with no list yet shows the copy, whatever version it is of. */
  const showCopy = async () => {
    if (sessions.length > 0) return;
    const copy = await saved.readList();
    if (copy === undefined || sessions.length > 0) return;
    sessions = parseSessions(copy.sessions);
    tell({ sessions });
  };

  /** @param {Answer | undefined} answer */
  const take = (answer) => {
    if (answer === undefined) {
      tell({ isInReach: false });
      void showCopy();
      return;
    }
    const { isWhole, total, build } = answer;
    const next = isWhole ? answer.sessions : mergeSessions(sessions, answer.sessions);
    if (next.length !== total) {
      // some are gone, and what changed does not tell which; or the viewer, put back to a version before, told what changed by its
      // own clock: neither the list nor its copy goes on from here
      const wasAskedForWhole = cursor === undefined;
      cursor = undefined;
      savedCursor = undefined;
      tell({ isInReach: true, build });
      if (!wasAskedForWhole) poll.poke();
      return;
    }
    cursor = answer.cursor;
    const isChanged = next !== sessions;
    const isAnotherMinute = minute !== minuteNow();
    sessions = next;
    minute = minuteNow();
    tell({ isInReach: true, build, sessions, minute });
    if (isChanged) save(answer);
    if (isChanged || isAnotherMinute) caughtUp();
  };

  /** Only what changed is written over a copy that can go on; the whole list takes its place. @param {Answer} answer */
  const save = (answer) => {
    const delta = answer.isWhole || savedCursor === undefined ? undefined : { since: savedCursor.version, changed: answer.sessions };
    void saved.saveList(sessions, answer.cursor, delta);
    savedCursor = answer.cursor;
  };

  const poll = pollWhileShown(page, { ask, told: take, everyMs, first: 'after-a-while' });

  return {
    /**
     * The browser's copy shown, if it says which version it is of: the viewer is asked for what changed since then. A list the
     * viewer has told meanwhile stands: it is newer.
     * @returns {Promise<boolean>} — whether there is a list to open a session from
     */
    async restore() {
      const copy = await saved.readList();
      if (cursor !== undefined) return true;
      if (copy?.version === undefined) return false;
      cursor = { run: copy.run, version: copy.version };
      savedCursor = cursor;
      sessions = parseSessions(copy.sessions);
      tell({ sessions });
      return true;
    },
    /** Asks the viewer now, and is done once the page is told what it answered, or that it did not. */
    look: () => poll.look(),
    /**
     * The viewer says that the list changed, or that it may have.
     * @param {string} [observed] - names what it read as it saw that
     */
    changed(observed) {
      poll.poke((patience) => ask(patience, observed));
    },
  };
}
