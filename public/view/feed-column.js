// @ts-check
// The column in which the page shows a session's feed, or a terminal. A session that is left stays there out of sight as it
// was shown, its feed going on, so that it shows at once as it is come back to: as many sessions as there is room for.
//
// On a phone a finger draws what is shown aside, and the tab beside comes along (feed-pager.js). Nothing is to hold the page
// up under the finger. So the feeds of the tabs beside are put together ahead, and laid out unseen, and what the feeds are
// told meanwhile waits.
import { placeOf, tabBeside } from '../model/herdr.js';
import { addressOf, openedAt } from '../model/page-address.js';
import { isRecord } from '../model/narrow.js';
import { agentOf, nameOf } from '../model/opened.js';
import { h, isByTouch, isNarrow } from './dom.js';
import { watchFeedSwipe } from './edge-swipe.js';
import { createFeedPager } from './feed-pager.js';
import { recall, remember } from './remembered.js';
import { createSwipeAlong } from './swipe-along.js';

/** How long after something is shown on a phone the feeds of the tabs beside it are put together. */
const besideAfterMs = 1500;
/** What the feeds are told waits while a finger draws one aside, and at most so long after it moved last, or was lifted. */
const heldMostMs = 2000;
/** So many feeds go on out of sight at most, short as they may be. */
const keptAtMost = 20;
/** Where the browser keeps the place a reader of the app is at. */
const placeKey = 'viewer.readingPlace';

/**
 * @typedef {import('./feed-pager.js').Direction} Direction
 * @typedef {import('./session-view.js').ReadingPlace} ReadingPlace
 */

/**
 * A session's feed, mounted.
 * @typedef {object} Feed
 * @property {HTMLElement} scroller — holds it
 * @property {Pick<import('./session-view.js').MountedSession, 'place' | 'restore' | 'keepPlace'>} view
 * @property {import('../model/composer.js').Agent} agent — whose session it was mounted for
 * @property {() => void} dispose
 */

/**
 * @template {Feed} F
 * @typedef {object} ColumnParts
 * @property {HTMLElement} main — the page's part for what it shows: the tabs over it, its head, and the column under that
 * @property {HTMLElement} tabs
 * @property {HTMLElement} calls — they stay in the column whatever it shows
 * @property {{ now: () => Pick<import('./page-state.js').PageNow, 'sessions' | 'layout' | 'lit'> }} state
 * @property {(id: string, agent: Feed['agent'], startAt: ReadingPlace | undefined) => F} mount — a session's feed, its reader at
 *   a place of it, or at its end
 * @property {(address: string) => void} go — the page goes there
 * @property {() => () => void} hold — what the feeds are told waits until the function given back is called (feed-hub.js)
 * @property {() => boolean} canSwipe — a finger drawn over the feed is the page's: on a phone, with nothing slid in over it
 * @property {boolean} isApp — the page runs as an app, which a phone may discard while it is away: it opens at the place its
 *   reader was at
 */

/**
 * @template {Feed} F
 * @param {ColumnParts<F>} parts
 */
export function createFeedColumn({ main, tabs, calls, state, mount, go, hold, canSwipe, isApp }) {
  const column = h('div', { className: 'feed-column' }, [calls]);
  const body = h('div', { className: 'main-body' }, [column]);
  /** What the column shows: a session's feed, or a terminal. @type {HTMLElement | undefined} */
  let shown;
  /** The session whose feed that is, none for a terminal. @type {{ id: string, feed: F } | undefined} */
  let session;
  /** Where the reader left each session. @type {Map<string, ReadingPlace>} */
  const places = new Map();
  /** The feeds that go on out of sight, by session: the one left longest ago first. @type {Map<string, F>} */
  const kept = new Map();
  const roomFor = elementsAtMost();
  /**
   * A feed goes on out of sight, however long it is, and of the others as many as there is room for: those left longest ago are
   * let go of. They grow while they are there, and are counted as they are by now.
   * @param {string} id @param {F} feed
   */
  const keep = (id, feed) => {
    const others = [...kept].map(([other, { scroller }]) => ({ other, elements: elementsIn(scroller) }));
    kept.set(id, feed);
    let elements = others.reduce((sum, one) => sum + one.elements, elementsIn(feed.scroller));
    for (const oldest of others) {
      if (kept.size <= keptAtMost && elements <= roomFor) break;
      elements -= oldest.elements;
      kept.get(oldest.other)?.dispose();
      kept.delete(oldest.other);
    }
  };
  if (isApp) keepPlaceOver(places, () => session && { session: session.id, place: session.feed.view.place() });

  // ---------- What is shown

  /**
   * Where the reader of the session shown is, noted before anything on the page is as it is to be for what comes in its place: with
   * tables shown another way another message is at the top.
   */
  const notePlace = () => {
    if (session !== undefined) places.set(session.id, session.feed.view.place());
  };
  /** The session shown goes out of sight, for others to be let go of if there is no room for all. */
  const leave = () => {
    if (session === undefined) return;
    keep(session.id, session.feed);
    session = undefined;
  };
  /**
   * @param {HTMLElement} element — a session's feed, or a terminal
   * @param {HTMLElement} head
   * @param {{ under: readonly HTMLElement[], beside: readonly HTMLElement[] }} around — under it in the column, and beside that
   */
  const show = (element, head, { under, beside }) => {
    // the body stays in the page: a long feed taken out of it and put back is laid out anew, for seconds on a phone
    if (body.parentElement === main) main.children[1]?.replaceWith(head);
    else main.replaceChildren(tabs, head, body);
    for (const child of [...column.children]) if (child !== calls && !child.classList.contains('scroller')) child.remove();
    for (const feed of column.querySelectorAll(':scope > .scroller')) {
      // on a phone the feed left stays laid out though unseen: its tab is beside this one, and a swipe back brings it
      feed.classList.toggle('beside', isNarrow() && feed === shown);
      feed.classList.toggle('parked', feed !== element);
    }
    if (element.parentElement !== column) column.append(element);
    column.append(...under);
    for (const child of [...body.children]) if (child !== column) child.remove();
    body.append(...beside);
    shown = element;
    // swiped to: what came along is what is shown now, in its place already
    pager.clear();
    putBesideTogether();
  };

  // ---------- The tab beside

  /** What the tab beside the one shown opens, in herdr's order of its workspace's tabs: none past the first or the last. @param {Direction} direction */
  const besideOf = (direction) => {
    const opened = openedAt(location.hash);
    const address = opened && tabBeside(state.now().lit, opened, direction);
    return address === undefined ? undefined : openedAt(address);
  };
  /**
   * The feed of the tab beside, put together out of sight if it is not kept already.
   * @param {Direction} direction
   * @returns {HTMLElement | undefined} — none for a terminal: its live screen is not drawn ahead
   */
  const feedAhead = (direction) => {
    const opened = besideOf(direction);
    if (opened?.kind !== 'session') return undefined;
    const known = kept.get(opened.id);
    if (known !== undefined) return known.scroller;
    const feed = mount(opened.id, agentShown(opened.id), places.get(opened.id));
    feed.scroller.classList.add('parked');
    column.prepend(feed.scroller);
    keep(opened.id, feed);
    return feed.scroller;
  };
  /** On a phone, once what is shown has settled, the feeds of the tabs beside are put together for a swipe. */
  const putBesideTogether = () => {
    const then = shown;
    const put = () => {
      if (shown !== then || !canSwipe()) return;
      if (column.classList.contains('swiping')) return void setTimeout(put, besideAfterMs);
      const ahead = [feedAhead('next'), feedAhead('previous')];
      for (const feed of column.querySelectorAll(':scope > .scroller.parked')) feed.classList.toggle('beside', ahead.some((one) => one === feed));
    };
    setTimeout(put, besideAfterMs);
  };
  /** @param {string} id — one nobody has told of is taken for Claude Code's */
  const agentShown = (id) => agentOf(id, state.now()) ?? 'claude';

  // ---------- The swipe

  /** The session the reader swiped to, until it is shown. @type {string | undefined} */
  let swipedTo;
  /** Ends the wait of the feeds, held while one is drawn aside. @type {(() => void) | undefined} */
  let endHold;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let holdTimer;
  const letFeedsGoOn = () => {
    endHold?.();
    endHold = undefined;
  };
  const letFeedsGoOnLater = () => {
    clearTimeout(holdTimer);
    holdTimer = setTimeout(letFeedsGoOn, heldMostMs);
  };
  /**
   * What comes along with a swipe: the feed of the tab beside, if it is put together, or else a card with its name. No feed is
   * put together as the finger moves.
   * @param {Direction} direction
   */
  const comingAlong = (direction) => {
    const opened = besideOf(direction);
    if (opened === undefined) return undefined;
    const feed = opened.kind === 'session' ? kept.get(opened.id) : undefined;
    if (feed !== undefined) return feed.scroller;
    column.querySelector(':scope > .tab-card')?.remove();
    const card = h('div', { className: `tab-card ${opened.kind}` }, [
      h('span', { className: 'tab-card-kind', text: opened.kind === 'pane' ? 'Terminal' : 'Session' }),
      h('span', { className: 'tab-card-name', text: nameOf(opened, state.now()) ?? 'Untitled' }),
    ]);
    column.append(card);
    return card;
  };
  /** @param {string} selector */
  const partOfMain = (selector) => {
    const found = main.querySelector(selector);
    return found instanceof HTMLElement ? found : undefined;
  };
  // the open tab's mark in the row of the tabs goes along, and the title gives way to the one beside
  const along = createSwipeAlong({
    strip: () => partOfMain('.herdr-tab-strip'),
    tabBeside(direction) {
      const opened = besideOf(direction);
      return opened && placeOf(state.now().layout, opened)?.tab.id;
    },
    title: () => partOfMain('.session-head > .title'),
    titleBeside(direction) {
      const opened = besideOf(direction);
      return opened && nameOf(opened, state.now());
    },
  });
  const pager = createFeedPager({
    column,
    shown: () => shown,
    beside: comingAlong,
    go(direction) {
      const opened = besideOf(direction);
      if (opened === undefined) return;
      swipedTo = opened.id;
      go(addressOf(opened));
    },
    width: () => column.clientWidth,
    frame: (draw) => void requestAnimationFrame(draw),
    later: (ms, done) => void setTimeout(done, ms),
    along: {
      follow: along.follow,
      settle: along.settle,
      clear() {
        along.clear();
        letFeedsGoOn();
      },
    },
  });
  watchFeedSwipe(window, column, {
    holds: (target) => canSwipe() && target instanceof Node && shown?.contains(target) === true,
    follow(across) {
      endHold ??= hold();
      letFeedsGoOnLater();
      pager.follow(across);
    },
    settle(direction) {
      letFeedsGoOnLater();
      pager.settle(direction);
    },
  });

  return {
    /**
     * The feed of a session about to be shown, asked for before anything else is made of it: as it was left, if it is kept still,
     * or mounted anew. So is one mounted while the session was taken for another agent's.
     * @param {string} id
     * @returns {F}
     */
    take(id) {
      const agent = agentShown(id);
      notePlace();
      if (session?.id === id) {
        session.feed.dispose();
        session = undefined;
      }
      const feed = kept.get(id);
      kept.delete(id);
      if (feed?.agent === agent) return feed;
      feed?.dispose();
      return mount(id, agent, places.get(id));
    },
    /**
     * A session shown in place of what was, its reader where they left it.
     * @param {string} id
     * @param {F} feed — as take gave it
     * @param {{ head: HTMLElement, under: readonly HTMLElement[], beside: readonly HTMLElement[] }} around
     */
    showFeed(id, feed, { head, under, beside }) {
      leave();
      show(feed.scroller, head, { under, beside });
      session = { id, feed };
      // swiped to, it stands where it is to be already
      if (swipedTo !== id) feed.view.restore(places.get(id) ?? { kind: 'bottom' });
      swipedTo = undefined;
    },
    /** A terminal shown in place of what was. @param {HTMLElement} terminal @param {HTMLElement} head */
    showTerminal(terminal, head) {
      notePlace();
      leave();
      show(terminal, head, { under: [], beside: [] });
    },
    /** The feed of a session that goes on here, shown or out of sight. @param {string} id @returns {F | undefined} */
    feedOf: (id) => (session?.id === id ? session.feed : kept.get(id)),
    /** Runs a change that resizes the feed shown, its reader staying at what they read. @param {() => void} change */
    keepPlace(change) {
      if (session === undefined) change();
      else session.feed.view.keepPlace(change);
    },
  };
}

/** @param {HTMLElement} scroller */
const elementsIn = (scroller) => scroller.getElementsByTagName('*').length;

/**
 * As many elements as the feeds out of sight may have together: each costs the page about 3 KB, and a long session's feed has
 * some 20,000 of them. An iPhone's Safari let go of a page that kept seven feeds of 17,000 beside its own, and opened it anew,
 * every feed gone. A tablet, wide as it is, has a phone's Safari behind it: more than a phone, far fewer than a computer.
 */
function elementsAtMost() {
  if (isNarrow()) return 8_000;
  return isByTouch() ? 20_000 : 200_000;
}

/**
 * Has the place its reader is at outlive the page: a phone may discard an app's page while it is away, and opens the address
 * anew as it is come back to. Only the session of the address is taken to its place.
 * @param {Map<string, ReadingPlace>} places — by session
 * @param {() => { session: string, place: ReadingPlace } | undefined} readerNow — none while no session is shown
 */
function keepPlaceOver(places, readerNow) {
  const opened = openedAt(location.hash);
  const saved = placeSaved();
  if (saved !== undefined && opened?.kind === 'session' && opened.id === saved.session) places.set(saved.session, saved.place);
  const save = () => {
    const now = readerNow();
    if (now !== undefined) remember(placeKey, JSON.stringify({ session: now.session, ...now.place }));
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  });
  // it may go without having been hidden first
  window.addEventListener('pagehide', () => {
    if (document.visibilityState === 'visible') save();
  });
}

/** @returns {{ session: string, place: ReadingPlace } | undefined} — none saved, or the end, where a session opens anyway */
function placeSaved() {
  try {
    /** @type {unknown} */
    const saved = JSON.parse(recall(placeKey));
    if (!isRecord(saved) || typeof saved.session !== 'string' || typeof saved.id !== 'string' || !Number.isFinite(saved.offset)) return undefined;
    return { session: saved.session, place: { kind: 'message', id: saved.id, offset: Number(saved.offset) } };
  } catch {
    return undefined; // nothing saved
  }
}
