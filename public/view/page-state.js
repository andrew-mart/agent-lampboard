// @ts-check
// What the page knows and what its user has chosen, in one place and apart from the page itself: what the viewer tells, what
// is open, what the lists are narrowed to. What follows from it is told with it: which list the sidebar shows, herdr's layout
// with its lamps. Whoever learns something changes it here, and need not know what shows it: each part of the page names what
// it is drawn from, and is drawn anew once any of that is another.
import { markOutside } from '../model/folder-filter.js';
import { everyGroup, groupsShownNow, markHiddenGroups } from '../model/group-filter.js';
import { keptLit, onCalls, withTabLampsOff } from '../model/lamps.js';

/**
 * @typedef {import('../model/herdr.js').HerdrLayout} HerdrLayout
 * @typedef {import('../model/herdr.js').Opened} Opened
 * @typedef {import('../model/group-filter.js').GroupsShown} GroupsShown
 * @typedef {import('./sidebar-head.js').SidebarMode} SidebarMode
 */

/**
 * What is told to the page or chosen on it. A value is another once it is another object: one told again as it was is given
 * as the same.
 * @typedef {object} Told
 * @property {import('../model/session-list.js').Workspaces} workspaces — the herdr workspace of each session
 * @property {HerdrLayout} layout — what herdr shows
 * @property {import('../model/lamps.js').SeenPanes} seen — the answers seen
 * @property {import('../model/lamps.js').KeptPanes} kept — the agents kept lit to come back to
 * @property {import('../model/lamps.js').Calls} calls — the sessions on a call from this page
 * @property {Opened | undefined} opened — what the address of the page names, none for the list
 * @property {readonly Opened[]} recentTabs — what was opened, the latest first
 * @property {boolean} isInSight — the page is not behind another tab, nor put away
 * @property {string} search — the words in the search box
 * @property {SidebarMode} listChosen — the list to show in the sidebar where herdr is there
 * @property {string | undefined} folder — the one the lists are narrowed to
 * @property {GroupsShown} groupsChosen — the groups of workspaces to show in herdr's list
 */

/**
 * What follows from that.
 * @typedef {object} Follows
 * @property {boolean} isHerdrThere
 * @property {SidebarMode} mode — the list the sidebar shows
 * @property {GroupsShown} groups — the groups of workspaces shown: all while the sidebar lists the sessions, which are in none
 * @property {HerdrLayout} lit — herdr's layout as the lamps show it, what the lists leave out marked so
 */

/** @typedef {Readonly<Told & Follows>} PageNow */

/** @type {Told & Follows} */
const nothingTold = {
  workspaces: { herdr: false, of: new Map(), icons: new Map() },
  layout: { herdr: false, workspaces: [] },
  seen: new Map(),
  kept: new Map(),
  calls: new Map(),
  opened: undefined,
  recentTabs: [],
  isInSight: true,
  search: '',
  listChosen: 'herdr',
  folder: undefined,
  groupsChosen: everyGroup,
  isHerdrThere: false,
  mode: 'sessions',
  groups: everyGroup,
  lit: { herdr: false, workspaces: [] },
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
  from(['mode', 'layout', 'groupsChosen'], ({ mode, layout, groupsChosen }) => ({ groups: mode === 'herdr' ? groupsShownNow(groupsChosen, layout) : everyGroup })),
  from(['layout', 'kept', 'calls', 'groups', 'folder'], ({ layout, kept, calls, groups, folder }) => {
    // the lamps of a tab turned off are out whatever else lights them
    const lamps = withTabLampsOff(onCalls(keptLit(layout, kept), calls));
    return { lit: markOutside(markHiddenGroups(lamps, groups), folder) };
  }),
];

/**
 * @typedef {object} Part — of the page
 * @property {readonly (keyof PageNow)[]} names — what it is drawn from
 * @property {(now: PageNow) => void} draw
 * @property {PageNow | undefined} drawnFrom — the state it was drawn from last
 */

/** @param {Partial<Told>} [told] - what is known as the page opens */
export function createPageState(told = {}) {
  /** @type {PageNow} */
  let now = following.reduce((next, { find }) => ({ ...next, ...find(next) }), { ...nothingTold, ...told });
  /** In the order they are drawn. @type {Set<Part>} */
  const parts = new Set();
  let isDrawing = false;

  /** The first part that is not drawn from the state as it is. */
  const nextToDraw = () => [...parts].find(({ names, drawnFrom }) => drawnFrom === undefined || names.some((name) => !Object.is(drawnFrom[name], now[name])));
  /** @param {Part} part */
  const draw = (part) => {
    part.drawnFrom = now;
    try {
      part.draw(now);
    } catch (error) {
      console.error(error);
    }
  };
  const drawWhatChanged = () => {
    // changed as a part is drawn: what follows of that is drawn once that part is
    if (isDrawing) return;
    isDrawing = true;
    for (let part = nextToDraw(); part !== undefined; part = nextToDraw()) draw(part);
    isDrawing = false;
  };

  return {
    /** What the page knows now, and what follows from it. */
    now: () => now,
    /**
     * Something was told or chosen: what is drawn from it is drawn anew before this returns — or, called as a part is drawn,
     * before what that was drawn for does.
     * @param {Partial<Told>} told
     */
    change(told) {
      const before = now;
      now = { ...now, ...told };
      for (const { names, find } of following) if (names.some((name) => !Object.is(before[name], now[name]))) now = { ...now, ...find(now) };
      drawWhatChanged();
    },
    /**
     * A part of the page drawn now, and anew each time something it is drawn from is another. The parts are drawn in the order
     * they were first.
     * @template {keyof PageNow} Name
     * @param {readonly Name[]} names — what it is drawn from: nothing else is given to it
     * @param {(now: Pick<PageNow, Name>) => void} draws
     * @returns {() => void} — lets go of the part: it is drawn no more
     */
    watch(names, draws) {
      /** @type {Part} */
      const part = { names, draw: draws, drawnFrom: undefined };
      parts.add(part);
      if (isDrawing) draw(part);
      else drawWhatChanged();
      return () => void parts.delete(part);
    },
  };
}
