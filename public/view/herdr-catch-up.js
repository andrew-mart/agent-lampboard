// @ts-check
// herdr as the page has it, kept up with the viewer's: what it shows, whose lamps are out because their answers were seen, or
// stay lit to come back to, when its tabs were opened last, and where the sessions ran in it. And what the page has done there: a look at herdr follows each,
// so that the change shows at once.
import { parseArchiveReply } from '../model/composer.js';
import { agentToKeepLit, parseHerdrLayout } from '../model/herdr.js';
import { tabActed } from '../model/herdr-commands.js';
import { parseHistory } from '../model/history.js';
import { answersSeen, keepToggled } from '../model/lamps.js';
import { parseSessionNames } from '../model/session-names.js';
import { parseWorkspaces } from '../model/session-list.js';
import { tellHerdr, tellViewer } from './ask-viewer.js';
import { createKeptLamps, createSeenAnswers } from './lamp-marks.js';
import { createLastOpened } from './last-opened.js';
import { pollWhileShown } from './polling.js';
import { revalidatedPoll } from './revalidated-polls.js';

/**
 * @typedef {import('./ask-viewer.js').Patience} Patience
 * @typedef {import('../model/herdr.js').HerdrPane} HerdrPane
 * @typedef {ReturnType<typeof createHerdrCatchUp>} HerdrCatchUp
 */

/**
 * @param {{
 *   page: import('./polling.js').PollingPage,
 *   state: import('./page-state.js').PageState,
 *   everyMs: number,
 * }} parts — state: told all of it; everyMs: how long after an answer the viewer is asked again, unless it says that
 *   something changed
 */
export function createHerdrCatchUp({ page, state, everyMs }) {
  // an answer with nothing in it, nothing having changed, gives the very same object as before
  const askForLayout = revalidatedPoll('/api/herdr', parseHerdrLayout);
  const askForWorkspaces = revalidatedPoll('/api/workspaces', parseWorkspaces);
  const askForHistory = revalidatedPoll('/api/history', parseHistory);
  const askForNames = revalidatedPoll('/api/session-names', parseSessionNames);
  const seenAnswers = createSeenAnswers(storageOrNone());
  const keptLamps = createKeptLamps();
  const lastOpened = createLastOpened((times) => state.change({ lastOpened: times }));
  state.change({ seen: seenAnswers.now() });
  seenAnswers.onChange((seen) => state.change({ seen }));
  keptLamps.onChange((kept) => state.change({ kept }));
  // what the page shows its reader sees: the lamp of its finished agent goes out, before anything is drawn with it
  state.watch(['layout', 'opened', 'isInSight', 'seen'], ({ layout, opened, isInSight, seen }) => {
    for (const mark of answersSeen(layout, isInSight ? opened : undefined, seen)) seenAnswers.change(mark);
  });

  /** What herdr shows, told once the marks on its agents are: the lamp of an answer seen elsewhere does not light up for a moment. @param {Patience} patience */
  const readLayout = async (patience) => {
    const [layout] = await Promise.all([askForLayout(patience), seenAnswers.look(patience), keptLamps.look(patience), lastOpened.look(patience)]);
    if (layout !== undefined) state.change({ layout });
  };
  /** The workspaces of the sessions: the list goes by them, and is searched by them. @param {Patience} patience */
  const readWorkspaces = async (patience) => {
    const workspaces = await askForWorkspaces(patience);
    if (workspaces !== undefined) state.change({ workspaces });
  };
  /** @param {Patience} patience */
  const readHistory = async (patience) => {
    const history = await askForHistory(patience);
    if (history !== undefined) state.change({ history });
  };
  /** The short names of the sessions, which their tabs have too; a session in no tab has one as well. @param {Patience} patience */
  const readNames = async (patience) => {
    const names = await askForNames(patience);
    if (names !== undefined) state.change({ names });
  };
  const ofSessions = pollWhileShown(page, { ask: (patience) => Promise.all([readWorkspaces(patience), readHistory(patience), readNames(patience)]), everyMs, first: 'after-a-while' });
  const ofLayout = pollWhileShown(page, { ask: readLayout, everyMs, first: 'after-a-while' });

  /** An agent kept lit to come back to, or its mark taken off: at once here, then on the other devices. @param {HerdrPane} pane */
  const toggleKept = (pane) => keptLamps.change(keepToggled(pane, state.now().kept));

  return {
    /**
     * The viewer says what changed, by the topics it tells of (server/changes.js), or that all of it may have.
     * @param {readonly string[] | 'all'} topics
     */
    changed(topics) {
      const isOf = (/** @type {readonly string[]} */ own) => topics === 'all' || own.some((topic) => topics.includes(topic));
      if (isOf(['workspaces', 'history', 'session-names'])) ofSessions.poke();
      if (isOf(['herdr', 'seen', 'kept', 'last-opened'])) ofLayout.poke();
    },
    /** What herdr shows is asked for though the page is out of sight, and shows once this is done. */
    look: ofLayout.look,
    /** So is where the sessions ran in it. */
    lookAtHistory: ofSessions.look,
    /** The page shows this tab, by its id, and its reader sees it; none: it shows none. */
    showsTab: lastOpened.shows,
    toggleKept,
    /** The agent of the session, or the terminal, that the page shows. */
    toggleKeptOpen() {
      const { opened, layout } = state.now();
      const agent = opened && agentToKeepLit(layout, opened);
      if (agent !== undefined) toggleKept(agent);
    },
    /**
     * What was done shows once this is over. One that nothing was heard of may be done all the same: herdr is looked at then too,
     * which is not waited for, the viewer being out of reach maybe.
     * @type {import('../model/herdr-commands.js').CarryOut}
     */
    async carryOut(name, parts) {
      const outcome = await tellHerdr(name, parts);
      if (outcome.ok) await ofLayout.look();
      else if (outcome.error === 'no-answer') void ofLayout.look();
      return outcome;
    },
    /**
     * Another short name made up for a session, and for the tab it runs in: the viewer's model takes seconds. It shows as what a
     * command does (carryOut).
     * @param {string} session
     * @returns {Promise<import('../model/herdr-commands.js').TabActed>}
     */
    async nameAnew(session) {
      const outcome = tabActed(await tellViewer('/api/session-names/another', { session }));
      if (outcome.ok) await Promise.all([ofLayout.look(), ofSessions.look()]);
      else if (outcome.error === 'no-answer') void ofLayout.look();
      return outcome;
    },
    /**
     * A side conversation of Codex archived, as Codex does in its terminal. It shows as what a command does (carryOut).
     * @param {string} session
     * @returns {Promise<{ ok: boolean }>}
     */
    async archiveSide(session) {
      const reply = parseArchiveReply(await tellViewer('/api/side/archive', { session }));
      if (reply?.ok) await ofLayout.look();
      else if (reply === undefined) void ofLayout.look();
      return { ok: reply?.ok === true };
    },
  };
}

/** @returns {Storage | undefined} */
function storageOrNone() {
  try {
    return window.localStorage;
  } catch {
    return undefined; // the browser keeps nothing for the page
  }
}
