// @ts-check
// Session feed: subscribes to the entry stream and renders entries as they arrive.
import { expandedRows, layoutActivity } from '../model/activity.js';
import { anchorLabel, parseBookmarks, promptAnchor } from '../model/bookmarks.js';
import { interpretEntry } from '../model/entry.js';
import { formatDuration, formatMoment, formatTokens } from '../model/format.js';
import { isRecord, text } from '../model/narrow.js';
import { askViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { inlineImage } from './picture.js';
import { icon } from './icons.js';
import { renderMarkdown } from './markdown.js';
import { markCommands } from './command-mentions.js';
import { markPoints } from './point-replies.js';
import { createFeedCopy } from '../model/feed-copy.js';
import { modelName } from '../model/session-facts.js';
import { parseSessionStatus } from '../model/session-status.js';
import { keptEntries, lastActivityOf } from '../model/offline.js';
import { queueAfter, waitingPrompts } from '../model/queue.js';
import { lookFor, nothingSent, spaced, withoutGivenBack } from '../model/sent-prompts.js';
import { sentBubble, waitingBubble } from './waiting-bubble.js';
import { createToolRow } from './tool-view.js';

/**
 * @typedef {import('../model/entry.js').DisplayEvent} DisplayEvent
 * @typedef {import('../model/bookmarks.js').Bookmark} Anchor — a message one can come back to: a prompt, an answer, a subagent report
 * @typedef {'connecting' | 'missing' | 'idle' | 'working'} SessionStatus
 * @typedef {(wanted: import('./feed-hub.js').Wanted) => import('./feed-hub.js').FeedSource} OpenFeed — a session's feed from
 *   the viewer, over the page's stream (feed-hub.js)
 * Where the reader is in the feed: at the bottom, following new messages, or at a message — the one at the top of the
 * view, offset px below the view's top edge (negative: partly scrolled past).
 * @typedef {{ kind: 'bottom' } | { kind: 'message', id: string, offset: number }} ReadingPlace
 *
 * @typedef {object} SessionMeta — what its transcript tells of a session, for its header
 * @property {string} [title]
 * @property {string} [customTitle]
 * @property {string} [model]
 * @property {number} [contextTokens]
 * @property {number} [contextWindow]
 * @property {number} [contextAt] - when the two were told, ms
 * @property {string} [effort]
 * @property {number} [costUsd]
 * @property {boolean} [extendedContext]
 *
 * @typedef {object} SessionListener — is told of a session as its feed goes on
 * @property {(meta: SessionMeta) => void} onMeta
 * @property {(status: SessionStatus) => void} onStatus
 * @property {(prompt: Anchor) => void} onPrompt — one of the entries shown
 * @property {(prompts: readonly Anchor[]) => void} onEarlierPrompts — those of the earlier entries the feed opened without, as the
 *   viewer gives them
 * @property {() => void} onReset — the feed starts over, the prompts told before with it
 *
 * @typedef {object} FeedQueue — what waits in Claude Code's queue
 * @property {() => void} sendNow
 * @property {() => void} takeBack — out of its terminal, into the page's box
 *
 * @typedef {object} Keeping — the session's copy kept to read offline, and to go on from (view/offline-store.js)
 * @property {() => Promise<import('./offline-store.js').SavedFeed | undefined>} load
 * @property {(feed: import('./offline-store.js').SavedFeed) => void} save
 * @property {() => boolean} online — whether the viewer answers now
 */

/**
 * The feed of a session, or of a subagent of it. A subagent's goes without all that stands from `bookmarks` on: it is not gone back
 * to, rewound or read offline, and nobody is told of it.
 * @typedef {object} FeedToMount
 * @property {HTMLElement} scroller — it is shown in
 * @property {string} sessionId
 * @property {string} [agentId] - the subagent's
 * @property {string} program — that writes the session down, by name
 * @property {OpenFeed} openFeed
 * @property {Promise<ReadonlySet<string>>} [skills] - the session's skills called by $ (Codex's), with it, as the viewer tells them
 * @property {import('./bookmark-store.js').BookmarkStore | undefined} [bookmarks]
 * @property {import('./check-store.js').CheckStore | undefined} [checks] - the green checks on messages
 * @property {((prompt: Anchor) => void) | undefined} [onRewind] - offers to rewind to before a prompt
 * @property {FeedQueue | undefined} [queue]
 * @property {ReadingPlace | undefined} [startAt] - where the reader left the session last time: at the bottom, unless told
 * @property {Keeping} [keeping]
 * @property {SessionListener} [listener]
 *
 * @typedef {object} MountedSession
 * @property {HTMLElement} element
 * @property {() => void} dispose
 * @property {() => ReadingPlace} place
 * @property {(place: ReadingPlace) => void} restore — the reader taken back to the place they were at: the session shown again, its
 *   feed gone on out of sight
 * @property {(change: () => void) => void} keepPlace — runs a change that resizes the feed (a font, wide tables), the reader kept at
 *   the same message
 * @property {(id: string) => boolean} scrollToAnchor — whether the message is in the feed
 * @property {(where: { place: string | undefined, at: number | undefined }) => Promise<void>} goToPlace — the feed goes to a tool call,
 *   "call:" and its id, or to a message, "entry:" and its record's; with neither there, to what was said last by then. What is not
 *   loaded yet is loaded first
 * @property {() => readonly HTMLElement[]} promptElements
 * @property {() => boolean} hasEarlier — the session opened with its latest part, the rest is not loaded
 * @property {() => Promise<void>} loadEarlier — more of it
 * @property {(text: string, lastInFeed: string | undefined) => void} expectPrompt — a prompt sent from the page: shown, as sent,
 *   until Claude Code writes it down, which it may have done by now; lastInFeed: what lastPrompt gave before it could be typed
 * @property {() => string | undefined} lastPrompt — the id of the prompt written down last, if one is
 * @property {(words: string) => void} forgetGivenBack — those not written down that the agent gave back: they are in the box again
 * @property {() => void} forgetSent — those not written down let go of: the session's tab went on with another session — /clear, /new,
 *   /resume — they never will be
 * @property {() => void} forgetSentCommands — the slash commands among them, a dialog having opened in the terminal
 * @property {(at: boolean) => void} agentAtPrompt — whether the agent is at its prompt: the calls still waiting shown cut short while
 *   it is, agy writing nothing when stopped
 * @property {(lead: HTMLElement | undefined) => void} setLead — what goes over the feed, above all of it: the conversation the
 *   session's tab went on from; none, nothing
 */

/** Gap between a jumped-to message and the top of the scroll area, px. */
export const jumpMarginPx = 16;

/** Within this long a browser has scrolled the feed smoothly to a message gone to. */
const smoothScrollMs = 1500;

/** A session with no new entries for longer than this counts as stopped, even if the turn has not ended. */
const staleMs = 15 * 60_000;
/** The feed follows new messages only from its very bottom: a line above it, the reader is reading the history. */
const stickPx = 8;
/**
 * How many of the latest entries a session opens with — hours of work; the earlier ones load on request. A phone lays
 * out a few thousand entries for seconds, and a tablet is not much quicker, wide as it is: both start with fewer.
 */
const initialTail = { wide: 2000, narrow: 800 };
/**
 * How many of its latest entries a session not kept opens with first: shown at once, the rest of the tail asked for
 * after them — over a slow way to the viewer the latest come in a moment, not after the whole tail. A phone shows a
 * message or two on its screen and lays out slowly: it starts with fewer.
 */
const quickTails = { wide: 50, narrow: 20 };
/**
 * New entries are kept for reading offline at most this often — and at once when the page is put away or the session
 * closed. Each time the whole copy, hundreds of entries, is copied into the browser's store in the page's own thread: a
 * tablet stood still for over a second at it, every fifteen seconds while an agent wrote.
 */
const keepDelayMs = 120_000;

/**
 * @param {FeedToMount} options
 * @returns {MountedSession}
 */
export function mountSession({
  scroller, sessionId, agentId, program, openFeed, skills = Promise.resolve(new Set()),
  bookmarks, checks, onRewind, queue, startAt, keeping, listener,
}) {
  // The history arrives in batches of a thousand entries: laid out after each, a long session would be laid out again
  // and again as it grows. It stays hidden until the whole history is in, then is shown once, at the bottom.
  const thread = h('div', { className: 'thread', attrs: { hidden: '' } });
  // Meanwhile the reader sees that it loads, and how far it got.
  const loadingCount = h('span', { className: 'loading-count' });
  const loadingText = h('span', { text: 'Loading the session…' });
  const loading = h('div', { className: 'loading', attrs: { role: 'status' } }, [h('span', { className: 'spark', text: '✻' }), loadingText, loadingCount]);
  // a session with nothing written down yet — Codex opened in a tab writes its conversation only with the first
  // message — says so in place of its feed, until the conversation comes
  const empty = h('div', { className: 'feed-empty', text: 'Nothing is written down yet: the conversation starts with its first message — write it in the box below.', attrs: { hidden: '' } });
  // A long session opens with its latest part; the rest comes on request.
  const earlier = h('button', { className: 'earlier', attrs: { type: 'button', hidden: '' } });
  const working = h('div', { className: 'working', attrs: { hidden: '' } }, [h('span', { className: 'spark', text: '✻' }), h('span', { text: 'Working…' })]);
  const jump = h('button', { className: 'jump', title: 'Jump to the latest message', attrs: { type: 'button', hidden: '' } }, [icon('down')]);
  const waitingBox = h('div', { className: 'waiting-prompts', attrs: { hidden: '' } });
  // The copy kept from the last time shows at once while the viewer sends the session, marked as being brought up to
  // date — or, the viewer out of reach, as the copy it is — under its latest message, where the reader looks as a session
  // opens; the session the viewer sends takes its place.
  const keptThread = h('div', { className: 'thread kept', attrs: { hidden: '' } });
  const updatingText = h('span', { text: 'Updating…' });
  const updating = h('div', { className: 'updating', attrs: { role: 'status', hidden: '' } }, [h('span', { className: 'spark', text: '✻' }), updatingText]);
  // over the latest entries shown while the rest of the tail comes: where the earlier ones will be
  const loadingEarlier = h('div', { className: 'loading-earlier', attrs: { role: 'status', hidden: '' } }, [h('span', { className: 'spark', text: '✻' }), h('span', { text: 'Loading earlier messages…' })]);
  // the conversation the session's tab went on from, over all of it
  const lead = h('div', { className: 'session-lead', attrs: { hidden: '' } });
  const element = h('div', { className: 'session' }, [lead, earlier, loadingEarlier, keptThread, updating, thread, loading, empty, working, waitingBox, jump]);
  const anchors = createAnchors(bookmarks, checks, onRewind);
  /** @type {HTMLElement[]} */
  const prompts = [];
  /**
   * A whole entry of this session's transcript, for a tool row whose output the stream left out.
   * @param {number} full — where the entry's line starts
   * @returns {Promise<unknown>}
   */
  const loadEntry = async (full) => {
    const entry = await askViewer('/api/entry', { session: sessionId, at: full, agent: agentId });
    if (entry === undefined) throw new Error(`The viewer server gave no entry at ${full} of session ${sessionId}`);
    return entry;
  };
  const feed = createFeed({ thread, waitingBox }, sessionId, {
    loadEntry,
    queue,
    openFeed,
    skills,
    program,
    anchor: anchors.decorate,
    onPrompt(prompt) {
      const promptElement = anchors.find(prompt.id);
      if (promptElement !== undefined) prompts.push(promptElement);
      listener?.onPrompt(prompt);
    },
  });
  const unsubscribe = bookmarks?.onChange(anchors.refresh);
  const unsubscribeChecks = checks?.onChange(anchors.refresh);
  const resetFeed = () => {
    feed.reset();
    anchors.clear();
    prompts.length = 0;
    // an answer still coming for the earlier prompts is the feed's before
    earlierAsked++;
    listener?.onReset();
  };
  /** The latest ask for the prompts of the earlier entries: an answer to one asked before it is dropped. */
  let earlierAsked = 0;
  /**
   * The prompts among the earlier entries the feed opened without, asked of the viewer for the outline to list them all
   * (server/stream.js: earlierPrompts); a subagent's feed lists none.
   * @param {number} count
   */
  const askEarlierPrompts = (count) => {
    const turn = ++earlierAsked;
    if (count === 0 || agentId !== undefined) return;
    void fetchEarlierPrompts(sessionId, count).then((earlier) => {
      if (turn === earlierAsked && !disposed && earlier !== undefined) listener?.onEarlierPrompts(earlier);
    });
  };
  /** @type {SessionMeta} */
  let meta = {};
  /** @type {import('../model/session-status.js').SessionStatus | undefined} */
  let sessionStatus;
  /** The viewer has sent the session — or gone on from the copy shown. */
  let ready = false;
  /** The feed is shown: the session the viewer sent, or the copy kept, gone on from. */
  let shown = false;
  let received = 0;
  /** @type {(() => void)[]} */
  let onReady = [];

  const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= stickPx;
  /** Within a screen of the top of what is shown — or all of it in view. */
  const nearTop = () => scroller.scrollTop <= scroller.clientHeight;
  const toBottom = () => {
    scroller.scrollTop = scroller.scrollHeight;
  };
  // Once loaded, the feed stays at the newest messages until the reader scrolls up: images that load late and a box
  // that grows below the feed (an attachment, a phone keyboard) would otherwise leave it short of the bottom.
  let stuck = true;
  const keepAtBottom = new ResizeObserver(() => {
    if (shown && stuck) toBottom();
  });
  keepAtBottom.observe(thread);
  keepAtBottom.observe(scroller);
  // the agent at its prompt — agy, stopped, writes nothing of it: a turn with no end written is not at work
  const agent = { atPrompt: false };
  const refreshStatus = () => {
    const live = feed.isWorking() && !agent.atPrompt && Date.now() - feed.lastActivity() < staleMs;
    working.hidden = !(ready && live);
    listener?.onStatus(ready ? (live ? 'working' : 'idle') : 'connecting');
  };

  /**
   * The feed starts over: the reader stays where they were once the history is in again, what they saw in view meanwhile.
   * @param {'updating' | 'earlier'} mark — what the view kept says: being brought up to date, under it; or the earlier
   *   entries coming, over it
   */
  const startOver = (mark) => {
    resumeAt = currentPlace();
    keepStale(mark);
    resetFeed();
    meta = {};
    ready = false;
    shown = false;
    received = 0;
    copy = createFeedCopy(undefined);
    thread.hidden = true;
    earlier.hidden = true;
    loading.hidden = !keptThread.hidden;
    loadingCount.textContent = '';
  };
  /**
   * What the reader saw stays in view while the session comes anew in its place: marked as being brought up to date, or
   * — the rest of its tail coming — where the earlier entries will be.
   * @param {'updating' | 'earlier'} mark
   */
  const keepStale = (mark) => {
    if (thread.hidden || thread.childElementCount === 0) return;
    keptThread.replaceChildren(...thread.childNodes);
    keptThread.hidden = false;
    thread.hidden = true;
    if (mark === 'earlier') {
      loadingEarlier.hidden = false;
      return;
    }
    keptThread.after(updating);
    updatingText.textContent = 'Updating…';
    updating.hidden = false;
  };
  /** How many entries are not loaded, on the button that loads them — as many as it loads, of those. @param {number} count */
  const showEarlier = (count) => {
    const part = Math.min(count, wholeTail);
    earlier.textContent = part < count ? `Show ${part.toLocaleString('en-US')} of ${count.toLocaleString('en-US')} earlier entries` : `Show ${count.toLocaleString('en-US')} earlier entries`;
    earlier.hidden = !(count > 0);
  };
  /** How many entries the feed opened without: on the button that loads them, their prompts asked for. @param {number} count */
  const learnEarlier = (count) => {
    showEarlier(count);
    askEarlierPrompts(count);
  };
  /**
   * The session's feed from the viewer, over the page's stream: from the copy held — what came since alone — or, with
   * none to go on from, from its start.
   * @param {number | undefined} tail — how many of the latest entries to start with; undefined — the whole session
   * @returns {import('./feed-hub.js').FeedSource}
   */
  const connect = (tail) => {
    const next = openFeed({ session: sessionId, ...(agentId === undefined ? {} : { agent: agentId }), ...(tail === undefined ? {} : { tail }), from: () => copy.goOnFrom() });
    let opened = false;
    // the session sent from its start with its latest entries alone, those before them counted
    let cutShort = false;
    /**
     * The stream lost, or back and going on from the copy: the session shown is behind it until the viewer tells it is up
     * to date again — said under its latest message, its status no longer the one it had: not "Working" over a feed that
     * stopped moving, a phone's app brought back.
     * @param {string} words
     */
    const fallBehind = (words) => {
      if (!shown) return;
      updatingText.textContent = words;
      if (!ready) return;
      ready = false;
      thread.after(updating);
      updating.hidden = false;
      refreshStatus();
    };
    next.on('open', (data) => {
      // a reconnect with no copy to go on from: the viewer sends the session from its start
      if (opened && !(isRecord(data) && data.resumed === true)) startOver('updating');
      else if (opened) fallBehind('Updating…');
      opened = true;
      if (!keptThread.hidden) updatingText.textContent = 'Updating…';
    });
    next.on('error', () => {
      // the viewer is out of reach: the kept copy meanwhile, until the page's stream is open again (feed-hub.js)
      if (!shown) void showKept('out of reach');
      else fallBehind('Reconnecting…');
    });
    next.on('earlier', (data) => {
      copy.take('earlier', data);
      learnEarlier(copy.earlier());
      cutShort = true;
    });
    next.on('session-status', (data) => {
      const status = parseSessionStatus(data);
      if (status === undefined || (sessionStatus !== undefined && status.at < sessionStatus.at)) return;
      sessionStatus = status;
      listener?.onMeta(metaWithStatus(meta, sessionStatus));
    });
    next.on('entries', (data) => {
      empty.hidden = true;
      const entries = Array.isArray(data) ? data : [];
      copy.take('entries', entries);
      if (ready) scheduleKeep();
      const update = feed.apply(entries);
      if (Object.keys(update).length > 0) {
        meta = { ...meta, ...update };
        listener?.onMeta(metaWithStatus(meta, sessionStatus));
      }
      if (!ready) {
        received += entries.length;
        loadingCount.textContent = `${received.toLocaleString('en-US')} entries`;
      }
      if (shown && stuck) toBottom();
      if (ready) refreshStatus();
    });
    next.on('cursor', (data) => {
      // the copy held is not what the viewer says it sent, whatever went wrong: read anew
      if (copy.take('cursor', data) === 'out-of-step') readAnew();
      else feed.allIn();
    });
    next.on('ready', () => {
      ready = true;
      feed.allIn();
      empty.hidden = thread.childElementCount > 0;
      if (shown) {
        updating.hidden = true;
        refreshStatus();
      } else showFeed();
      keepNow();
      const waiting = onReady;
      onReady = [];
      for (const resolve of waiting) resolve();
      // the latest entries shown: the rest of the tail asked for — a copy gone on from is shown as it is
      if (tail === quickTail && cutShort) widenWhenRead();
    });
    next.on('reset', () => {
      copy.take('reset', null);
      // a copy shown that the viewer could not go on from: it stays in view while the session comes whole
      if (shown && !ready) {
        keepStale('updating');
        shown = false;
        loading.hidden = !keptThread.hidden;
      }
      resetFeed();
      meta = {};
      earlier.hidden = true;
    });
    next.on('missing', () => {
      loading.hidden = true;
      empty.hidden = false;
      listener?.onStatus('missing');
    });
    return next;
  };
  /** The copy held is out of step with the viewer: dropped, and the session read anew from its start. */
  const readAnew = () => {
    console.warn(`The feed of session ${sessionId}${agentId === undefined ? '' : ` (subagent ${agentId})`} was out of step with the viewer: it is read anew`);
    source?.close();
    startOver('updating');
    source = connect(tail);
  };
  /** The history in — or the copy kept, gone on from — the feed is shown once, at the reader's place, in place of a copy kept. */
  const showFeed = () => {
    keptThread.replaceChildren();
    keptThread.hidden = true;
    keptFeed?.dispose();
    keptFeed = undefined;
    updating.hidden = true;
    loadingEarlier.hidden = true;
    thread.hidden = false;
    loading.hidden = true;
    shown = true;
    const returned = resumeAt?.kind === 'message' && returnTo(resumeAt);
    resumeAt = undefined;
    stuck = !returned;
    if (stuck) toBottom();
    jump.hidden = stuck;
    refreshStatus();
  };
  // What the server sent, kept to read offline and to go on from: once the history is in, then at most every so often,
  // and when the page is put away or the session closed.
  let copy = createFeedCopy(undefined);
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let keepTimer;
  const keepNow = () => {
    clearTimeout(keepTimer);
    keepTimer = undefined;
    if (keeping === undefined || !ready) return;
    const kept = copy.kept(keptEntries);
    if (kept.entries.length === 0) return;
    keeping.save({ entries: [...kept.entries], earlier: kept.earlier, token: kept.token, lastActivity: lastActivityOf(kept.entries), savedAt: Date.now() });
  };
  const scheduleKeep = () => {
    keepTimer ??= setTimeout(keepNow, keepDelayMs);
  };
  const onHidden = () => {
    if (document.visibilityState === 'hidden') keepNow();
  };
  document.addEventListener('visibilitychange', onHidden);
  /**
   * The copy kept the last time, read, in a feed of its own until the session the viewer sends is in: shown once.
   * @param {'in reach' | 'out of reach'} viewer — whether the viewer answers, or the copy is all there is
   */
  const showKept = async (viewer) => {
    if (keeping === undefined) return;
    if (!keptThread.hidden) {
      if (viewer === 'out of reach') updatingText.textContent = 'Offline · the copy kept from before';
      return;
    }
    showKeptCopy(await keeping.load(), viewer);
  };
  /** The feed of the copy kept the last time, while that is what is shown. */
  /** @type {ReturnType<typeof createFeed> | undefined} */
  let keptFeed;
  /**
   * The copy kept the last time, in a feed of its own until the session the viewer sends is in.
   * @param {import('./offline-store.js').SavedFeed | undefined} saved
   * @param {'in reach' | 'out of reach'} viewer
   */
  const showKeptCopy = (saved, viewer) => {
    if (shown || !keptThread.hidden) return;
    if (saved === undefined) {
      if (viewer === 'out of reach') {
        loadingText.textContent = 'The viewer is out of reach, and this session is not saved to read offline.';
        loadingCount.textContent = '';
      }
      return;
    }
    keptFeed = createFeed({ thread: keptThread, waitingBox: h('div') }, sessionId, { loadEntry, openFeed, skills, program });
    const update = keptFeed.apply(saved.entries);
    if (Object.keys(update).length > 0) listener?.onMeta(metaWithStatus({ ...update, ...meta }, sessionStatus));
    keptThread.after(updating);
    updatingText.textContent = viewer === 'out of reach' ? 'Offline · the copy kept from before' : 'Updating…';
    keptThread.hidden = false;
    updating.hidden = false;
    loading.hidden = true;
    toBottom();
  };
  /**
   * The copy kept the last time, shown at once as the session itself — the viewer sends what came since alone: its
   * latest so many entries, those before counted as earlier, marked as being brought up to date under its latest message.
   * @param {{ entries: readonly unknown[], earlier: number, token: string }} saved
   * @param {number | undefined} tail
   */
  const showCopy = (saved, tail) => {
    const dropped = tail === undefined ? 0 : Math.max(saved.entries.length - tail, 0);
    const entries = saved.entries.slice(dropped);
    copy = createFeedCopy({ entries, earlier: saved.earlier + dropped, token: saved.token });
    const update = feed.apply(entries);
    if (Object.keys(update).length > 0) {
      meta = { ...meta, ...update };
      listener?.onMeta(metaWithStatus(meta, sessionStatus));
    }
    learnEarlier(copy.earlier());
    showFeed();
    thread.after(updating);
    updatingText.textContent = 'Updating…';
    updating.hidden = false;
  };
  /** A phone's, or a tablet's: slow to lay out, swiped through tab to tab. */
  const narrow = matchMedia('(max-width: 820px), (pointer: coarse)').matches;
  /** The tail a session is shown with: its latest entries come first (quickTail), then the rest of it. */
  const wholeTail = narrow ? initialTail.narrow : initialTail.wide;
  const quickTail = narrow ? quickTails.narrow : quickTails.wide;
  /** How many of the latest entries the stream starts with; undefined once the whole session was asked for. */
  /** @type {number | undefined} */
  let tail = quickTail;
  /** The latest entries shown, the rest of the tail asked for: they stay in view, marked over them where it will come. */
  const widen = () => {
    widenNearTop = false;
    source?.close();
    startOver('earlier');
    tail = wholeTail;
    source = connect(tail);
  };
  /** The rest of the tail waits until the reader scrolls up near the top of the latest entries shown. */
  let widenNearTop = false;
  /**
   * The latest entries shown, the rest of the tail asked for — at once on a computer; on a phone once the reader scrolls
   * up near their top, or at once when they all are in view: hundreds of entries laid out at once hold a phone's page up
   * for a second or more, the tabs swiped through meanwhile, while one glanced at needs its latest entries alone.
   */
  const widenWhenRead = () => {
    if (!narrow || nearTop()) widen();
    else widenNearTop = true;
  };
  /** @type {import('./feed-hub.js').FeedSource | undefined} */
  let source;
  let disposed = false;
  if (keeping === undefined) source = connect(tail);
  else {
    const kept = keeping;
    // the copy kept first: gone on from when it has a token and the viewer answers, else shown until the session is in
    void kept
      .load()
      .catch(() => undefined)
      .then((saved) => {
        if (disposed) return;
        if (saved !== undefined && saved.token !== undefined && kept.online()) showCopy({ entries: saved.entries, earlier: saved.earlier, token: saved.token }, wholeTail);
        else showKeptCopy(saved, kept.online() ? 'in reach' : 'out of reach');
        source = connect(tail);
      });
  }
  /**
   * The whole session, the reader staying at the message they were at.
   * @returns {Promise<void>} — once it is in
   */
  // a part more at a time, as many as the session opened with: a long session whole would be thousands of entries — a
  // phone's page thrown away for its size
  const loadEarlier = () => {
    // the rest of the tail comes with it
    widenNearTop = false;
    source?.close();
    startOver('updating');
    tail = tail === undefined ? undefined : tail + wholeTail;
    source = connect(tail);
    return new Promise((resolve) => onReady.push(resolve));
  };
  earlier.addEventListener('click', () => void loadEarlier());
  // Scrolling up lets go of the bottom and shows the button back to it; reaching the bottom sticks to it again. What
  // shows under the feed brought to the bottom before the browser tells of it — a mark, the working line — moved no one
  // up: it lets go of nothing.
  let scrolledTo = scroller.scrollTop;
  /** Where the feed goes to a message, scrolled smoothly, until it is there. @type {number | undefined} */
  let goingTo;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let arriving;
  // not on its way to a message: the feed made anew stands where it was, and would never get there
  const widenOnceNearTop = () => {
    if (widenNearTop && goingTo === undefined && nearTop()) widen();
  };
  /** @param {number} top */
  const goSmoothly = (top) => {
    goingTo = Math.max(0, top);
    clearTimeout(arriving);
    // its reader may have drawn it up to its top instead, and the browser says no more of that
    arriving = setTimeout(() => {
      goingTo = undefined;
      // out of sight by now it is as high as its box alone (style.css: .parked), and is looked at as it is come back to
      if (scroller.scrollHeight > scroller.clientHeight) widenOnceNearTop();
    }, smoothScrollMs);
    scroller.scrollTo({ top, behavior: 'smooth' });
  };
  /** The feed goes to an element of it, and shows by a flash where it landed. @param {HTMLElement} target */
  const show = (target) => {
    const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - jumpMarginPx;
    // what was unfolded to show it makes the feed longer: following its end, it would be gone from there at once
    stuck = stuck && top >= scroller.scrollHeight - scroller.clientHeight - stickPx;
    jump.hidden = stuck;
    // Long jump: most of the way instantly, the last screen smoothly, so the direction is visible.
    const distance = top - scroller.scrollTop;
    if (Math.abs(distance) > scroller.clientHeight * 2) scroller.scrollTop = top - Math.sign(distance) * scroller.clientHeight;
    goSmoothly(top);
    // The highlight shows exactly where the jump landed; the animation restarts via a reflow.
    target.classList.remove('flash');
    void target.offsetWidth;
    target.classList.add('flash');
  };
  const onScroll = () => {
    const up = scroller.scrollTop < scrolledTo;
    scrolledTo = scroller.scrollTop;
    if (!shown) return;
    stuck = nearBottom() || (stuck && !up);
    jump.hidden = stuck;
    if (goingTo !== undefined && Math.abs(scrolledTo - goingTo) < 1) goingTo = undefined;
    widenOnceNearTop();
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  jump.addEventListener('click', () => {
    stuck = true;
    toBottom();
    jump.hidden = true;
  });
  /** @returns {ReadingPlace} */
  const currentPlace = () => {
    if (!shown || stuck) return { kind: 'bottom' };
    const top = scroller.getBoundingClientRect().top;
    const message = [...thread.querySelectorAll('[data-anchor]')].find((anchored) => anchored.getBoundingClientRect().bottom > top);
    return message instanceof HTMLElement && message.dataset.anchor !== undefined ? { kind: 'message', id: message.dataset.anchor, offset: message.getBoundingClientRect().top - top } : { kind: 'bottom' };
  };
  /**
   * @param {{ id: string, offset: number }} place
   * @returns {boolean} — false if the message is no longer in the feed (the session was rewound)
   */
  const returnTo = ({ id, offset }) => {
    const message = anchors.find(id);
    if (message === undefined) return false;
    scroller.scrollTop += message.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset;
    return true;
  };
  /** @type {ReadingPlace | undefined} */
  let resumeAt = startAt;
  const timer = setInterval(refreshStatus, 30_000);
  const relayout = () => feed.relayout();
  document.addEventListener(activityModeEvent, relayout);

  return {
    element,
    dispose() {
      disposed = true;
      keepNow();
      document.removeEventListener('visibilitychange', onHidden);
      source?.close();
      feed.dispose();
      keptFeed?.dispose();
      onReady = [];
      clearInterval(timer);
      clearTimeout(arriving);
      document.removeEventListener(activityModeEvent, relayout);
      scroller.removeEventListener('scroll', onScroll);
      keepAtBottom.disconnect();
      unsubscribe?.();
      unsubscribeChecks?.();
    },
    async goToPlace({ place, at }) {
      const find = () => (place?.startsWith('call:') ? feed.revealCall(place.slice('call:'.length)) : place?.startsWith('entry:') ? anchors.ofRecord(place.slice('entry:'.length)) : undefined);
      const isEarlier = () => at === undefined || at < anchors.firstAt();
      let target = find();
      while (target === undefined && !earlier.hidden && isEarlier()) {
        await loadEarlier();
        target = find();
      }
      target ??= at === undefined ? undefined : anchors.lastBy(at);
      if (target !== undefined) show(target);
    },
    scrollToAnchor(id) {
      const target = anchors.find(id);
      if (target !== undefined) show(target);
      return target !== undefined;
    },
    promptElements: () => prompts,
    restore(place) {
      if (!shown) return;
      stuck = !(place.kind === 'message' && returnTo(place));
      if (stuck) toBottom();
      jump.hidden = stuck;
    },
    hasEarlier: () => !earlier.hidden,
    loadEarlier,
    expectPrompt: feed.expect,
    lastPrompt: feed.lastPrompt,
    forgetGivenBack: feed.forgetGivenBack,
    forgetSent() {
      feed.forgetSent();
    },
    forgetSentCommands() {
      feed.forgetSentCommands();
    },
    agentAtPrompt(at) {
      feed.callsCutShort(at);
      agent.atPrompt = at;
      refreshStatus();
    },
    setLead(shown) {
      lead.replaceChildren(...(shown === undefined ? [] : [shown]));
      lead.hidden = shown === undefined;
    },
    keepPlace(change) {
      // At the bottom the feed keeps following it by itself.
      if (!shown || stuck) {
        change();
        return;
      }
      // What is at the top edge of the view — a paragraph, a table row — stays there; a whole message would be too
      // coarse: the change may be inside it.
      const view = scroller.getBoundingClientRect();
      const atTop = document.elementFromPoint(view.left + view.width / 2, view.top + 4);
      const anchor = atTop instanceof HTMLElement && thread.contains(atTop) ? atTop : undefined;
      const before = anchor?.getBoundingClientRect().top;
      const place = currentPlace();
      change();
      if (anchor !== undefined && before !== undefined && anchor.isConnected) scroller.scrollTop += anchor.getBoundingClientRect().top - before;
      else if (place.kind === 'message') returnTo(place);
    },
    place: currentPlace,
  };
}

/**
 * A fresh statusline can describe a session with no messages yet. Replaying older messages must not replace it;
 * newer answers keep their own token counts and can reuse the reported window for the same model.
 * @param {SessionMeta} meta
 * @param {import('../model/session-status.js').SessionStatus | undefined} status
 * @returns {SessionMeta}
 */
function metaWithStatus(meta, status) {
  if (status === undefined) return meta;
  const next = { ...meta };
  const sameModel = meta.model === status.model;
  if (meta.contextAt !== undefined && Number.isFinite(meta.contextAt) && meta.contextAt > status.at) {
    if (sameModel && status.contextWindow !== undefined) next.contextWindow = status.contextWindow;
    if (sameModel && meta.effort === undefined && status.effort !== undefined) next.effort = status.effort;
    return next;
  }
  next.model = status.model;
  next.contextAt = status.at;
  if (status.contextTokens !== undefined) next.contextTokens = status.contextTokens;
  else if (!sameModel) delete next.contextTokens;
  if (status.contextWindow !== undefined) next.contextWindow = status.contextWindow;
  else if (!sameModel) delete next.contextWindow;
  if (status.effort !== undefined) next.effort = status.effort;
  else if (!sameModel) delete next.effort;
  return next;
}

/**
 * Messages one can come back to: each has a bookmark flag — an answer one under it as well, where it is read to its
 * end — and beside each flag a check that marks the message green, done with; its element can be found by id. Each
 * can be copied as it was written, the feed keeping bookmarks or not.
 * @param {import('./bookmark-store.js').BookmarkStore | undefined} bookmarks
 * @param {import('./check-store.js').CheckStore | undefined} checks
 * @param {((prompt: Anchor) => void) | undefined} onRewind — offers to rewind to a prompt; undefined in a subagent feed
 */
function createAnchors(bookmarks, checks, onRewind) {
  /** @type {Map<string, { element: HTMLElement, buttons: readonly HTMLButtonElement[], checkButtons: readonly HTMLButtonElement[], at: number }>} */
  const registry = new Map();
  const press = (/** @type {HTMLButtonElement} */ button, /** @type {boolean} */ on) => {
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', String(on));
    // The tooltip names the action the click will perform.
    button.title = on ? 'Remove bookmark' : 'Bookmark this message';
  };
  const pressCheck = (/** @type {HTMLButtonElement} */ button, /** @type {boolean} */ on) => {
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', String(on));
    const label = on ? 'Remove the check' : 'Check this message';
    button.title = label;
    button.setAttribute('aria-label', label);
  };
  return {
    /**
     * A prompt already sits in a .msg.user row, so the flag goes left of the bubble; answers and reports get wrapped.
     * @param {Anchor} anchor
     * @param {HTMLElement} content
     * @param {string} text — the message as it was written: what its copy button copies
     * @returns {HTMLElement}
     */
    decorate(anchor, content, text) {
      const holder = anchor.kind === 'prompt' ? content : h('div', { className: 'anchored' }, [content]);
      holder.classList.add('anchor');
      holder.dataset.anchor = anchor.id;
      /** @type {HTMLButtonElement[]} */
      const buttons = [];
      /** @type {HTMLButtonElement[]} */
      const checkButtons = [];
      /** A check, beside a bookmark flag — none where the feed keeps no checks. @param {string} className */
      const check = (className) => {
        if (checks === undefined) return [];
        const store = checks;
        const button = h('button', { className, attrs: { type: 'button' } }, [icon('check')]);
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          store.toggle(anchor.id);
        });
        pressCheck(button, store.has(anchor.id));
        checkButtons.push(button);
        return [button];
      };
      if (bookmarks !== undefined) {
        const store = bookmarks;
        /** @param {string} className */
        const flag = (className) => {
          const button = h('button', { className, attrs: { type: 'button' } }, [icon('bookmark')]);
          button.addEventListener('click', (event) => {
            event.stopPropagation();
            store.toggle(anchor);
          });
          press(button, store.has(anchor.id));
          buttons.push(button);
          return button;
        };
        holder.prepend(flag('bookmark-toggle'), ...check('check-toggle'));
        if (anchor.kind === 'answer') holder.append(flag('bookmark-toggle bookmark-under'), ...check('check-toggle check-under'));
      }
      // A prompt can be rewound to, as with Esc Esc in the terminal.
      if (anchor.kind === 'prompt' && onRewind !== undefined) {
        const rewind = h('button', { className: 'rewind-toggle', title: 'Rewind to before this message', attrs: { type: 'button', 'aria-label': 'Rewind to before this message' } }, [icon('rewind')]);
        rewind.addEventListener('click', (event) => {
          event.stopPropagation();
          onRewind(anchor);
        });
        holder.prepend(rewind);
      }
      // leftmost of a prompt's buttons; an answer's after its corner pair — left of the answer, or on a phone in its
      // corner beside them (style.css)
      const copy = copyMessageButton(text);
      if (anchor.kind === 'prompt') holder.prepend(copy);
      else content.before(copy);
      registry.set(anchor.id, { element: holder, buttons, checkButtons, at: Date.parse(anchor.at) });
      return holder;
    },
    refresh() {
      for (const [id, { buttons, checkButtons }] of registry) {
        for (const button of buttons) if (bookmarks !== undefined) press(button, bookmarks.has(id));
        for (const button of checkButtons) if (checks !== undefined) pressCheck(button, checks.has(id));
      }
    },
    /** @param {string} id */
    find: (id) => registry.get(id)?.element,
    /** A record of an answer may have several texts. @param {string} uuid @returns {HTMLElement | undefined} */
    ofRecord: (uuid) => (registry.get(uuid) ?? [...registry].find(([id]) => id.startsWith(`${uuid}:`))?.[1])?.element,
    /** What was said last by a moment. @param {number} moment @returns {HTMLElement | undefined} */
    lastBy: (moment) => [...registry.values()].findLast(({ at }) => at <= moment)?.element,
    firstAt: () => registry.values().next().value?.at ?? Infinity,
    clear: () => registry.clear(),
  };
}

/**
 * @typedef {object} FeedHooks — what a feed is given of what is around it. The copy kept is shown without what stands from
 *   `queue` on
 * @property {import('./tool-view.js').LoadEntry} loadEntry
 * @property {OpenFeed} openFeed — for the transcript of a subagent
 * @property {Promise<ReadonlySet<string>>} skills
 * @property {string} program
 * @property {FeedQueue | undefined} [queue] - what can be done with what waits in it
 * @property {(anchor: Anchor, content: HTMLElement, text: string) => HTMLElement} [anchor] - a message one can come back to, with
 *   what can be done with it; text: as it was written
 * @property {(prompt: Anchor) => void} [onPrompt]
 */

/**
 * Lays events out in the feed: prompts and markers as separate rows, Claude's answer as a turn block,
 * consecutive thinking and tool calls within a turn as one group. Under the feed — the prompts waiting in Claude
 * Code's queue (model/queue.js), until Claude takes them and they come as messages.
 * @param {{ thread: HTMLElement, waitingBox: HTMLElement }} parts
 * @param {string} sessionId
 * @param {FeedHooks} hooks
 */
function createFeed({ thread, waitingBox }, sessionId, hooks) {
  const { anchor = (_, content) => content } = hooks;
  /** The session's skills called by $, none till the viewer tells them: the answers shown till then marked again. */
  /** @type {ReadonlySet<string>} */
  let skills = new Set();
  void hooks.skills.then((known) => {
    skills = known;
    for (const answer of thread.querySelectorAll('.md.answer')) markCommands(answer, skills);
  });
  /** @type {import('../model/queue.js').Queue} */
  let queue = [];
  /** The prompts sent from the page: those that Claude Code has not written down yet show as sent. */
  let sent = nothingSent;
  /** The prompts written down, as they stand in the feed. @type {import('../model/sent-prompts.js').WrittenPrompt[]} */
  const prompts = [];
  /** The one written down last, known while the feed is laid out anew too. @type {string | undefined} */
  let lastPrompt;
  /** The feed has all that it goes back to: it comes in parts, and a prompt sent is looked for in the whole of it. */
  let isWhole = false;
  /** The waiting prompts on screen, to redraw them only when they change — entries come every few seconds. */
  let shownWaiting = '[]';
  const showWaiting = () => {
    const waiting = waitingPrompts(queue);
    // a sent one Claude Code queued shows as queued
    const queued = waiting.map(spaced);
    const unwritten = sent.unwritten.flatMap(({ text }) => {
      const at = queued.indexOf(spaced(text));
      if (at === -1) return [text];
      queued.splice(at, 1);
      return [];
    });
    const key = JSON.stringify([waiting, unwritten]);
    if (key === shownWaiting) return;
    shownWaiting = key;
    waitingBox.replaceChildren(...waiting.map((prompt) => waitingBubble(prompt, hooks.queue)), ...unwritten.map((text) => sentBubble(text, hooks.program)));
    waitingBox.hidden = waiting.length + unwritten.length === 0;
  };
  const lookForSent = () => {
    if (isWhole) sent = lookFor(sent, prompts);
    showWaiting();
  };
  /** @param {import('../model/sent-prompts.js').WrittenPrompt} prompt */
  const written = ({ id, text }) => {
    prompts.push({ id, text });
    lastPrompt = id;
  };
  /** A call row and the group it sits in: the result arrives later and changes the group layout. */
  /** @type {Map<string, { row: import('./tool-view.js').ToolRow, group: ActivityGroup }>} */
  const tools = new Map();
  /** The call whose output came last: what a file read brings with it follows that. @type {string} */
  let answered = '';
  /** @type {ActivityGroup[]} */
  const groups = [];
  // Groups whose rows changed while a batch of entries is applied: each is laid out once at the end of the batch,
  // not after every row — a group of dozens of tool calls would otherwise be laid out dozens of times.
  /** @type {Set<ActivityGroup>} */
  const changed = new Set();
  /** @type {HTMLElement | undefined} */
  let turn;
  /** @type {ActivityGroup | undefined} */
  let activity;
  let working = false;
  let lastActivity = 0;
  /** The model the session was told to run on last: by an answer its id, by /model its name. @type {string | undefined} */
  let runsOn;

  const top = (/** @type {HTMLElement} */ node) => {
    thread.append(node);
    turn = undefined;
    activity = undefined;
  };
  const currentTurn = () => {
    if (turn === undefined) {
      turn = h('div', { className: 'turn' });
      thread.append(turn);
    }
    return turn;
  };
  const currentActivity = () => {
    if (activity === undefined) {
      activity = createActivityGroup();
      groups.push(activity);
      currentTurn().append(activity.element);
    }
    return activity;
  };
  /** Ended as the rows shown go: the subagents' transcripts opened in them are followed until then. */
  let rowsLife = new AbortController();

  /**
   * What /model or /effort set, told until the next answer tells it itself. The conversation is as long as it was, so its
   * tokens stay; the window is the new model's. The model it ran on already, named again, keeps its id.
   * @param {import('../model/entry.js').Chosen} chosen
   * @param {string} at
   * @param {SessionMeta} meta
   */
  const choose = ({ model, effort }, at, meta) => {
    meta.contextAt = Date.parse(at);
    if (effort !== undefined) meta.effort = effort;
    if (model === undefined || (runsOn !== undefined && modelName(runsOn) === model)) return;
    meta.model = model;
    runsOn = model;
    meta.extendedContext = false;
  };

  /**
   * @param {DisplayEvent} event
   * @param {SessionMeta} meta — collects the details for the header
   */
  const apply = (event, meta) => {
    if ('at' in event) lastActivity = Math.max(lastActivity, Date.parse(event.at));
    switch (event.kind) {
      case 'prompt': {
        const prompt = promptAnchor(event);
        top(anchor(prompt, promptBubble(event), event.text));
        hooks.onPrompt?.(prompt);
        written(event);
        working = true;
        break;
      }
      case 'command':
        top(h('div', { className: 'msg user' }, [h('div', { className: 'slash-command', text: event.text })]));
        // a shell command or a slash command sent from the page is written down as this, not as a prompt
        written(event);
        break;
      case 'command-output':
        if (event.chosen !== undefined) choose(event.chosen, event.at, meta);
        top(h('pre', { className: event.isError ? 'command-output error' : 'command-output', text: event.text }));
        break;
      case 'text': {
        /** @type {Anchor} */
        const answer = { id: event.id, kind: 'answer', label: anchorLabel(event.text), at: event.at };
        const shown = h('div', { className: 'md answer' }, [renderMarkdown(event.text)]);
        // what it asks the reader to answer, and the commands it names, pressed, go into the prompt box (app.js)
        markPoints(shown);
        markCommands(shown, skills);
        currentTurn().append(anchor(answer, shown, event.text));
        activity = undefined;
        break;
      }
      case 'thinking': {
        const group = currentActivity();
        group.appendThinking(() => thinkingRow(event));
        changed.add(group);
        working = true;
        break;
      }
      case 'tool-call': {
        const { signal } = rowsLife;
        const row = createToolRow(event, {
          openSubagent: (toolUseId, holder) => void openSubagentTranscript({ sessionId, program: hooks.program, toolUseId, holder, openFeed: hooks.openFeed, signal }),
          loadEntry: hooks.loadEntry,
        });
        const group = currentActivity();
        tools.set(event.id, { row, group });
        group.appendTool(row);
        changed.add(group);
        working = true;
        break;
      }
      case 'tool-result': {
        const placed = tools.get(event.toolUseId);
        answered = event.toolUseId;
        placed?.row.applyResult(event);
        if (placed !== undefined) changed.add(placed.group);
        break;
      }
      case 'rules-came':
      case 'hook-said': {
        const placed = tools.get(event.toolUseId ?? answered);
        placed?.row.applyCame(event);
        if (placed !== undefined) changed.add(placed.group);
        break;
      }
      case 'task-notification': {
        const placed = event.toolUseId === undefined ? undefined : tools.get(event.toolUseId);
        placed?.row.applyNotification(event);
        if (placed !== undefined) changed.add(placed.group);
        top(notice(`Background task: ${event.summary}`, event.status === 'completed' ? 'info' : 'warning'));
        break;
      }
      case 'interrupted':
        top(notice('Interrupted by user', 'warning'));
        working = false;
        break;
      case 'subagent-report': {
        /** @type {Anchor} */
        const report = { id: event.id, kind: 'report', label: anchorLabel(event.text), at: event.at };
        top(anchor(report, card(`Subagent report${event.name === undefined ? '' : `: ${event.name}`}`, event.text, 'report'), event.text));
        break;
      }
      case 'context-summary':
        top(card('Summary of the earlier conversation (after compaction)', event.text, 'summary'));
        break;
      case 'meta':
        top(card(`${hooks.program} service message`, event.text, 'meta'));
        break;
      case 'notice':
        top(notice(event.text, event.tone));
        break;
      case 'compacted':
        top(divider(`Context compacted${event.trigger === 'auto' ? ' automatically' : ''}${event.preTokens === undefined ? '' : ` · was ${formatTokens(event.preTokens)}`}`));
        break;
      case 'turn-end':
        // how long the turn took, and when it ended
        (turn ?? thread).append(h('div', { className: 'turn-end' }, [h('span', { className: 'spark', text: '✻' }), h('span', { text: formatDuration(event.durationMs) }), h('time', { className: 'turn-end-at', text: ` · ${formatMoment(new Date(event.at))}`, attrs: { datetime: event.at } })]));
        turn = undefined;
        activity = undefined;
        working = false;
        break;
      case 'usage':
        meta.contextAt = Date.parse(event.at);
        meta.model = event.model;
        runsOn = event.model;
        meta.contextTokens = event.contextTokens;
        if (event.effort !== undefined) meta.effort = event.effort;
        break;
      case 'title':
        if (event.custom) meta.customTitle = event.title;
        else meta.title = event.title;
        break;
      case 'cost':
        meta.costUsd = event.usd;
        meta.extendedContext = event.extendedContext;
        break;
      default:
        exhaustive(event);
    }
  };

  return {
    /**
     * @param {readonly unknown[]} entries — transcript entries after the server filter
     * @returns {SessionMeta} — changes for the header
     */
    apply(entries) {
      /** @type {SessionMeta} */
      const meta = {};
      for (const entry of entries) {
        queue = queueAfter(queue, entry);
        // An entry that fails to render must not break the rest of the feed.
        try {
          for (const event of interpretEntry(entry)) apply(event, meta);
        } catch (error) {
          console.error('Could not render a transcript entry', isRecord(entry) ? entry.uuid : entry, error);
          top(notice('This record could not be shown — see the browser console', 'error'));
        }
      }
      for (const group of changed) group.refresh();
      changed.clear();
      lookForSent();
      return meta;
    },
    /** The feed has all that it goes back to: what comes from now on is written down after it. */
    allIn() {
      isWhole = true;
      lookForSent();
    },
    /** The action display mode changed — rebuild the layout of every group. */
    relayout() {
      for (const group of groups) group.refresh();
    },
    reset() {
      rowsLife.abort();
      rowsLife = new AbortController();
      thread.replaceChildren();
      prompts.length = 0;
      isWhole = false;
      tools.clear();
      groups.length = 0;
      changed.clear();
      turn = undefined;
      activity = undefined;
      working = false;
      lastActivity = 0;
      runsOn = undefined;
      queue = [];
      showWaiting();
    },
    /** The feed is shown no longer: what is followed in its rows is let go of. */
    dispose: () => rowsLife.abort(),
    isWorking: () => working,
    /** The row of a tool call, its group unfolded; none if the call is not in the feed. @param {string} id @returns {HTMLElement | undefined} */
    revealCall(id) {
      const placed = tools.get(id);
      return placed === undefined ? undefined : placed.group.reveal(placed.row);
    },
    lastActivity: () => lastActivity,
    /**
     * A prompt sent from the page, shown until Claude Code writes it down: it may have by now.
     * @param {string} text
     * @param {string | undefined} lastInFeed — the prompt that stood last in the feed before it could be typed, by its id
     */
    expect(text, lastInFeed) {
      sent = { ...sent, unwritten: [...sent.unwritten, { text, lastInFeed }] };
      lookForSent();
    },
    lastPrompt: () => lastPrompt,
    /** @param {string} words */
    forgetGivenBack(words) {
      sent = withoutGivenBack(sent, words);
      showWaiting();
    },
    /** The prompts sent from the page and not written down, let go of: they never will be. */
    forgetSent() {
      sent = { ...sent, unwritten: [] };
      showWaiting();
    },
    /**
     * The slash commands sent from the page and not written down, let go of: the terminal shows a dialog, which one of
     * them opened — /mcp, /model — and which writes it down only once it does something, if ever.
     */
    forgetSentCommands() {
      sent = { ...sent, unwritten: sent.unwritten.filter(({ text }) => !text.startsWith('/')) };
      showWaiting();
    },
    /** The calls still waiting shown cut short while the agent is at its prompt, as waiting again once it works. @param {boolean} on */
    callsCutShort(on) {
      for (const { row } of tools.values()) row.cutShort(on);
    },
  };
}

/**
 * @typedef {{ element: HTMLElement, appendThinking: (build: () => HTMLElement) => void, appendTool: (row: import('./tool-view.js').ToolRow) => void, refresh: () => void, reveal: (row: import('./tool-view.js').ToolRow) => HTMLElement }} ActivityGroup — reveal:
 *   unfolds the group for one of its rows to be seen
 */

/**
 * The action display mode is set by the header toggles (settings.js) through the data-activity and data-edits attributes on <html>
 * and the activityModeEvent event; this way it also applies to nested subagent feeds.
 * @returns {'compact' | 'detailed'}
 */
function activityMode() {
  return document.documentElement.dataset.activity === 'detailed' ? 'detailed' : 'compact';
}

export const activityModeEvent = 'viewer:activity-mode';

/**
 * A frame of consecutive thinking and tool calls; layoutActivity decides what is visible in it. A row is built and
 * put into the page only once it is to be seen: folded away, a long session's thousands of calls cost no DOM.
 * @returns {ActivityGroup}
 */
function createActivityGroup() {
  /** @type {{ build: () => HTMLElement, element: HTMLElement | undefined, item: () => import('../model/activity.js').ActivityItem, opened: boolean | undefined }[]} */
  const rows = [];
  let expanded = false;
  const header = h('button', { className: 'activity-header', attrs: { type: 'button' } });
  const element = h('div', { className: 'activity' }, [header]);

  const refresh = () => {
    const items = rows.map((row) => row.item());
    const edits = document.documentElement.dataset.edits === 'shown' ? 'shown' : 'folded';
    const layout = layoutActivity(items, { mode: activityMode(), expanded, edits });
    const opened = expandedRows(items, edits);
    renderActivityHeader(header, layout.header);
    // Without a header the first visible row is the top of the frame, so it needs no separator line above it.
    const flush = header.hidden ? layout.visible.indexOf(true) : -1;
    rows.forEach((row, index) => {
      const visible = layout.visible[index] === true;
      if (!visible && row.element === undefined) return;
      const shown = row.element ?? place(index, row.build());
      shown.hidden = !visible;
      shown.classList.toggle('flush', index === flush);
      // The setting opens its rows and closes them again; a row it never opened is left as it is — a question opens
      // by itself, a row opened by hand stays open.
      const open = opened[index] === true;
      if (open !== (row.opened ?? false) && shown instanceof HTMLDetailsElement) {
        shown.open = open;
        row.opened = open;
      }
    });
    element.hidden = layout.header.kind === 'none' && !layout.visible.includes(true);
  };
  header.addEventListener('click', () => {
    expanded = !expanded;
    refresh();
  });
  /**
   * Puts a row built just now into the page, before the next row that is already there.
   * @param {number} index
   * @param {HTMLElement} built
   */
  const place = (index, built) => {
    const row = rows[index];
    if (row !== undefined) row.element = built;
    const next = rows.slice(index + 1).find((later) => later.element !== undefined)?.element;
    element.insertBefore(built, next ?? null);
    return built;
  };
  /**
   * The caller lays the group out (refresh) once it has added everything it had.
   * @param {() => HTMLElement} build
   * @param {() => import('../model/activity.js').ActivityItem} item
   */
  const add = (build, item) => {
    rows.push({ build, element: undefined, item, opened: undefined });
  };

  return {
    element,
    appendThinking: (build) => add(build, () => ({ kind: 'thinking' })),
    appendTool: (row) => add(row.mount, () => ({ kind: 'tool', family: row.family, state: row.state(), rules: row.rules() })),
    refresh,
    reveal(row) {
      expanded = true;
      refresh();
      return row.mount();
    },
  };
}

/**
 * @param {HTMLButtonElement} header
 * @param {import('../model/activity.js').ActivityHeader} layout
 */
function renderActivityHeader(header, layout) {
  header.hidden = layout.kind === 'none';
  header.dataset.kind = layout.kind;
  switch (layout.kind) {
    case 'none':
      header.replaceChildren();
      return;
    case 'summary': {
      const errors = layout.errors === undefined ? [] : [h('span', { className: 'activity-errors', text: layout.errors })];
      header.replaceChildren(h('span', { className: 'spark', text: '✻' }), h('span', { className: 'activity-parts', text: layout.parts.join(', ') }), ...errors, h('span', { className: 'chevron' }, [icon('chevron')]));
      header.classList.toggle('expanded', layout.expanded);
      return;
    }
    case 'fold':
      header.replaceChildren(icon('chevron'), h('span', { text: `Show ${layout.hidden}` }));
      header.classList.remove('expanded');
      return;
    case 'unfold':
      header.replaceChildren(icon('chevron'), h('span', { text: 'Collapse' }));
      header.classList.add('expanded');
      return;
    default:
      exhaustive(layout);
  }
}

/**
 * @param {never} event
 * @returns {never}
 */
function exhaustive(event) {
  throw new Error(`Unhandled display event ${JSON.stringify(event)}`);
}

/**
 * A message's copy button: the message as it was written — an answer's markdown, not the page's text of it — put on the
 * clipboard; for a moment after, a tick and "Copied", or a cross and why not, should the browser refuse.
 * @param {string} text
 * @returns {HTMLButtonElement}
 */
function copyMessageButton(text) {
  const button = h('button', { className: 'copy-toggle', attrs: { type: 'button' } }, []);
  /** @param {string} label @param {string} drawn */
  const show = (label, drawn) => {
    button.title = label;
    button.setAttribute('aria-label', label);
    button.replaceChildren(icon(drawn));
  };
  show('Copy this message', 'copy');
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    // a page the browser gives no clipboard to — not a secure one — refuses as one that is refused
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => show('Copied', 'check'),
        () => show('The browser did not let the page copy', 'cross'),
      )
      .then(() => void setTimeout(() => show('Copy this message', 'copy'), copiedShownMs));
  });
  return button;
}

/** How long a message's copy button tells it copied, or could not. */
const copiedShownMs = 1500;

/**
 * @param {import('../model/entry.js').PromptEvent} event
 * @returns {HTMLElement}
 */
function promptBubble(event) {
  const bubble = h('div', { className: 'bubble', title: new Date(event.at).toLocaleString() }, [
    ...event.images.map(inlineImage),
    h('div', { className: 'bubble-text', text: event.text }),
  ]);
  if (event.queued) bubble.append(h('div', { className: 'queued', text: 'sent while Claude was working' }));
  return h('div', { className: 'msg user' }, [bubble]);
}

/**
 * @param {import('../model/entry.js').ThinkingEvent} event
 * @returns {HTMLElement}
 */
function thinkingRow(event) {
  const label = event.durationMs === undefined ? 'Thinking' : `Thought for ${formatDuration(event.durationMs)}`;
  const head = [h('span', { className: 'spark', text: '✻' }), h('span', { className: 'tool-label', text: label })];
  if (event.text.trim() === '') return h('div', { className: 'thinking empty', title: 'Claude Code does not store the thinking text in the transcript' }, head);
  // The text is rendered on the first open: most thinking stays folded, and a long session has hundreds of them.
  const body = h('div', { className: 'md thinking-text' });
  const row = h('details', { className: 'thinking' }, [h('summary', { className: 'tool-head' }, [...head, h('span', { className: 'chevron' }, [icon('chevron')])]), body]);
  row.addEventListener('toggle', () => {
    if (row.open && body.childElementCount === 0) body.append(renderMarkdown(event.text));
  });
  return row;
}

/**
 * @param {string} message
 * @param {import('../model/entry.js').Tone} tone
 * @returns {HTMLElement}
 */
function notice(message, tone) {
  return h('div', { className: `notice ${tone}`, text: message });
}

/**
 * @param {string} label
 * @returns {HTMLElement}
 */
function divider(label) {
  return h('div', { className: 'divider' }, [h('span', { text: label })]);
}

/**
 * @param {string} title
 * @param {string} body
 * @param {'report' | 'summary' | 'meta'} variant
 * @returns {HTMLElement}
 */
function card(title, body, variant) {
  const content = h('div', { className: 'md' });
  const details = h('details', { className: `card ${variant}` }, [h('summary', {}, [h('span', { text: title }), h('span', { className: 'chevron' }, [icon('chevron')])]), content]);
  details.addEventListener('toggle', () => {
    if (details.open && content.childElementCount === 0) content.append(renderMarkdown(body));
  });
  return details;
}

/**
 * A subagent's transcript where its reader asked for it — in the row of its call, in its task's: found by the call's id
 * and followed as a session is, until the signal tells that the place it was opened in is gone.
 * @param {{ sessionId: string, program: string, toolUseId: string, holder: HTMLElement, openFeed: OpenFeed, signal: AbortSignal }} opening
 */
export async function openSubagentTranscript({ sessionId, program, toolUseId, holder, openFeed, signal }) {
  const agents = await fetchSubagents(sessionId);
  if (signal.aborted) return;
  const agentId = text(agents?.find((agent) => agent.toolUseId === toolUseId)?.agentId);
  if (agentId === undefined) {
    holder.append(notice(agents === undefined ? "Could not get the subagent's transcript: the viewer did not answer." : 'Subagent transcript not found', 'warning'));
    return;
  }
  const scroller = h('div', { className: 'subagent' });
  holder.append(scroller);
  const view = mountSession({ scroller, sessionId, agentId, program, openFeed });
  signal.addEventListener('abort', () => view.dispose(), { once: true });
  scroller.append(view.element);
}

/**
 * The subagents of a session, by the calls that started them.
 * @param {string} sessionId
 * @returns {Promise<readonly Record<string, unknown>[] | undefined>} — none when the viewer did not answer
 */
async function fetchSubagents(sessionId) {
  const agents = await askViewer('/api/subagents', { session: sessionId });
  return Array.isArray(agents) ? agents.filter(isRecord) : undefined;
}

/**
 * The prompts of the first so many entries of a session the viewer shows — the earlier ones its feed opened without.
 * @param {string} sessionId
 * @param {number} first
 * @returns {Promise<readonly Anchor[] | undefined>} — none when the viewer did not answer
 */
async function fetchEarlierPrompts(sessionId, first) {
  const answer = await askViewer('/api/prompts', { session: sessionId, first });
  return isRecord(answer) ? parseBookmarks(answer.prompts) : undefined;
}
