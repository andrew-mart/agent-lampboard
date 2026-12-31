// @ts-check
// What the page knows and what its user has chosen, in one place and apart from the page itself: what the viewer tells, what
// is open, how the lists are ordered and narrowed. What follows from it is told with it: which list the sidebar shows, herdr's layout
// with its lamps, the sessions to list. Whoever learns something changes it here, and need not know what shows it: each part of
// the page names what it is drawn from, and is drawn anew once any of that is another.
import { markOutside } from '../model/folder-filter.js';
import { everyGroup, groupsShownNow, markHiddenGroups } from '../model/group-filter.js';
import { keptLit, onCalls, withTabLampsOff } from '../model/lamps.js';
import { noNames } from '../model/session-names.js';
import { groupedSessions, latestSession, listedSessions, rowsToDraw } from '../model/session-list.js';

/**
 * @typedef {import('../model/herdr.js').HerdrLayout} HerdrLayout
 * @typedef {import('../model/herdr.js').Opened} Opened
 * @typedef {import('../model/group-filter.js').GroupsShown} GroupsShown
 * @typedef {import('../model/session-list.js').SessionInfo} SessionInfo
 * @typedef {import('./sidebar-head.js').SidebarMode} SidebarMode
 */

/**
 * What is told to the page or chosen on it. The values are compared by identity: whoever tells one again unchanged tells the
 * very same object. A copy that says the same has all that shows it drawn anew.
 * @typedef {object} Told
 * @property {readonly SessionInfo[]} sessions — those the viewer lists, the latest active first
 * @property {import('../model/session-list.js').Workspaces} workspaces — the herdr workspace of each session
 * @property {import('../model/history.js').History} history — where the sessions ran in herdr
 * @property {import('../model/session-names.js').SessionNames} names — the short ones of the sessions
 * @property {HerdrLayout} layout — what herdr shows
 * @property {import('../model/lamps.js').SeenPanes} seen — the answers seen
 * @property {import('../model/lamps.js').KeptPanes} kept — the agents kept lit to come back to
 * @property {import('../model/last-opened.js').LastOpened} lastOpened — when herdr's tabs were opened last, on any device
 * @property {import('../model/lamps.js').Calls} calls — the sessions on a call from this page
 * @property {number} minute — the minute it is, for what tells how long ago something was: told as the sessions are
 * @property {boolean} isInReach — the viewer answers
 * @property {string | null} build — of the page it serves now, none until it has told
 * @property {ReadonlyMap<string, unknown>} saved — the sessions with a copy to read out of reach of the viewer, by their ids
 * @property {Opened | undefined} opened — what the address of the page names, none for the list
 * @property {import('../model/after-look.js').Shown | undefined} shown — what stands on the page: on a phone it stays so
 *   behind the list
 * @property {readonly import('../model/work-trees.js').WorkTree[]} workTrees — those that the session open works in; none over a terminal
 * @property {readonly Opened[]} recentTabs — what was opened, the latest first
 * @property {boolean} isInSight — the page is not behind another tab, nor put away
 * @property {string} search — the words in the search box
 * @property {SidebarMode} listChosen — the list to show in the sidebar where herdr is there
 * @property {import('../model/herdr.js').SessionOrder} sessionOrder — how the sessions stand in herdr's list
 * @property {string | undefined} folder — the one the lists are narrowed to
 * @property {GroupsShown} groupsChosen — the groups of workspaces to show in herdr's list
 * @property {boolean} withSdk — whether the sessions a program drives are listed too
 * @property {boolean} closedOnly — whether only the sessions closed in herdr are
 * @property {boolean} byWorkspace — whether the sessions are listed under their workspaces
 * @property {boolean} isFollowing — the page goes by itself to the session written to last
 * @property {number} rowsAtOnce — how many sessions are drawn at first, and as more are asked for each time
 * @property {number} rowsAtMost — how many are drawn now
 */

/**
 * What follows from that.
 * @typedef {object} Follows
 * @property {boolean} isHerdrThere
 * @property {SidebarMode} mode — the list the sidebar shows
 * @property {GroupsShown} groups — the groups of workspaces shown: all while the sidebar lists the sessions, which are in none
 * @property {HerdrLayout} lit — herdr's layout as the lamps show it, what the lists leave out marked so
 * @property {import('../model/session-list.js').Visibility} visibility — which sessions are listed, whatever is searched for
 * @property {Listing | undefined} listing — the sessions to list; none while the sidebar shows herdr's list
 * @property {SessionInfo | undefined} latest — the latest of the sessions listed, whatever is searched for
 * @property {ReadonlyMap<string, unknown> | undefined} copies — the sessions that can be read now, by their ids; none told
 *   while the viewer answers: every one
 */

/**
 * @typedef {ReturnType<typeof rowsToDraw<SessionInfo>> & { isGrouped: boolean }} Listing — isGrouped: its rows stand under the
 *   names of their workspaces
 */

/**
 * @typedef {Readonly<Told & Follows>} PageNow
 * @typedef {ReturnType<typeof createPageState>} PageState
 */

/** @type {Told & Follows} */
const nothingTold = {
  sessions: [],
  workspaces: { herdr: false, of: new Map(), icons: new Map() },
  history: {},
  names: noNames,
  layout: { herdr: false, workspaces: [] },
  seen: new Map(),
  kept: new Map(),
  lastOpened: new Map(),
  calls: new Map(),
  minute: 0,
  isInReach: true,
  build: null,
  saved: new Map(),
  opened: undefined,
  shown: undefined,
  workTrees: [],
  recentTabs: [],
  isInSight: true,
  search: '',
  listChosen: 'herdr',
  sessionOrder: 'lamps',
  folder: undefined,
  groupsChosen: everyGroup,
  withSdk: false,
  closedOnly: false,
  byWorkspace: false,
  isFollowing: false,
  rowsAtOnce: Number.POSITIVE_INFINITY,
  rowsAtMost: Number.POSITIVE_INFINITY,
  isHerdrThere: false,
  mode: 'sessions',
  groups: everyGroup,
  lit: { herdr: false, workspaces: [] },
  visibility: { withSdk: false, closedOnly: false, history: {} },
  listing: undefined,
  latest: undefined,
  copies: undefined,
};

/**
 * What follows from some of the state, found anew once any of that is another.
 * @template {keyof PageNow} Name
 * @param {readonly Name[]} names
 * @param {(now: Pick<PageNow, Name>) => Partial<PageNow>} find
 * @returns {{ names: readonly (keyof PageNow)[], find: (now: PageNow) => Partial<PageNow> }}
 */
const from = (names, find) => ({ names, find });

/** What follows from what, in this order: each may be made of what those before it found. */
const following = [
  from(['layout'], ({ layout }) => ({ isHerdrThere: layout.herdr })),
  from(['isHerdrThere', 'listChosen'], ({ isHerdrThere, listChosen }) => ({ mode: isHerdrThere ? listChosen : 'sessions' })),
  from(['mode', 'layout', 'groupsChosen'], ({ mode, layout, groupsChosen }) => ({
    groups: mode === 'herdr' ? groupsShownNow(groupsChosen, layout) : everyGroup,
  })),
  from(['layout', 'kept', 'calls', 'groups', 'folder'], ({ layout, kept, calls, groups, folder }) => {
    // the lamps of a tab turned off are out whatever else lights them
    const lamps = withTabLampsOff(onCalls(keptLit(layout, kept), calls));
    return { lit: markOutside(markHiddenGroups(lamps, groups), folder) };
  }),
  // what is closed in herdr is known only where herdr is
  from(['withSdk', 'closedOnly', 'workspaces', 'history', 'folder'], ({ withSdk, closedOnly, workspaces, history, folder }) => ({
    visibility: { withSdk, closedOnly: closedOnly && workspaces.herdr, history, folder },
  })),
  // a search typed starts from the first rows again
  from(['search', 'rowsAtOnce'], ({ rowsAtOnce }) => ({ rowsAtMost: rowsAtOnce })),
  from(
    ['mode', 'sessions', 'visibility', 'search', 'workspaces', 'names', 'byWorkspace', 'rowsAtMost'],
    ({ mode, sessions, visibility, search, workspaces, names, byWorkspace, rowsAtMost }) => {
      if (mode === 'herdr') return { listing: undefined };
      const found = listedSessions(sessions, { ...visibility, search, workspaces: workspaces.of, names: names.of });
      const isGrouped = byWorkspace && workspaces.herdr;
      const groups = isGrouped ? groupedSessions(found, workspaces.of) : [{ workspace: undefined, sessions: found }];
      return { listing: { ...rowsToDraw(groups, { limit: rowsAtMost, isGrouped }), isGrouped } };
    },
  ),
  from(['sessions', 'visibility'], ({ sessions, visibility }) => ({ latest: latestSession(sessions, visibility) })),
  from(['isInReach', 'saved'], ({ isInReach, saved }) => ({ copies: isInReach ? undefined : saved })),
];

/**
 * @typedef {object} Part — of the page
 * @property {readonly (keyof PageNow)[]} names — what it is drawn from
 * @property {(now: PageNow, before: PageNow | undefined) => void} draw
 * @property {PageNow | undefined} drawnFrom — the state it was drawn from last
 */

/** So often a part may change something as it is drawn, for one change told: once or twice is usual, and what goes on has no end. */
const changesAtMost = 20;

/** @param {Partial<Told>} [told] - what is known as the page opens */
export function createPageState(told = {}) {
  /** @type {PageNow} */
  let now = following.reduce((next, { find }) => ({ ...next, ...find(next) }), { ...nothingTold, ...told });
  /** In the order they are drawn. @type {Set<Part>} */
  const parts = new Set();
  let isDrawing = false;

  /** The first part that is not drawn from the state as it is. */
  const nextToDraw = () => [...parts].find(({ names, drawnFrom }) => drawnFrom === undefined || names.some((name) => !Object.is(drawnFrom[name], now[name])));
  /** @param {Part} part @returns {boolean} — whether it changed something as it was drawn */
  const draw = (part) => {
    const before = part.drawnFrom;
    const from = now;
    part.drawnFrom = now;
    isDrawing = true;
    try {
      part.draw(now, before);
    } catch (error) {
      console.error(error);
    }
    isDrawing = false;
    return now !== from;
  };
  const drawWhatChanged = () => {
    // changed as a part is drawn: that is drawn to its end first, and itself again if need be
    if (isDrawing) return;
    /**
     * How often each has changed something by now, told by what it is drawn from: one may come anew each time another is drawn.
     * @type {Map<string, number>}
     */
    const changes = new Map();
    for (let part = nextToDraw(); part !== undefined; part = nextToDraw()) {
      const names = part.names.join(', ');
      const times = changes.get(names) ?? 0;
      // left as it stands, for the others to be drawn
      if (times === changesAtMost) part.drawnFrom = now;
      else if (draw(part)) changes.set(names, times + 1);
    }
    for (const [names, times] of changes) {
      if (times === changesAtMost) console.error(new Error(`The part of the page drawn from ${names} changes, each time it is drawn, what has it drawn again`));
    }
  };

  return {
    /** What the page knows now, and what follows from it. */
    now: () => now,
    /**
     * Something was told or chosen. All that is drawn from it has been drawn anew when this returns. Called while a part is
     * drawn it returns at once, and the drawing goes on from what was told.
     * @param {Partial<Told>} told
     */
    change(told) {
      const before = now;
      now = { ...now, ...told };
      for (const { names, find } of following) if (names.some((name) => !Object.is(before[name], now[name]))) now = { ...now, ...find(now) };
      drawWhatChanged();
    },
    /**
     * A part of the page: drawn now, and anew each time something it is drawn from is another. The parts are drawn in the order
     * they came in. Called while a part is drawn this returns at once, and the new part is drawn after that one.
     * @template {keyof PageNow} Name
     * @param {readonly Name[]} names — what it is drawn from: nothing else is given to it
     * @param {(now: Pick<PageNow, Name>, before: Pick<PageNow, Name> | undefined) => void} draws — before: what it was drawn
     *   from last, none at first
     * @returns {() => void} — lets go of the part: it is drawn no more
     */
    watch(names, draws) {
      /** @type {Part} */
      const part = { names, draw: draws, drawnFrom: undefined };
      parts.add(part);
      drawWhatChanged();
      return () => {
        parts.delete(part);
        // whoever could let go of it may be there as long as the page is: the lists it was drawn from are not to be
        part.drawnFrom = undefined;
      };
    },
  };
}
