// @ts-check
// The page's feeds over one stream of its own (server/feeds.js), where an EventSource each would use up the few
// connections a browser opens to the viewer once the page follows a few sessions at once — the one it shows and those
// it keeps ready. Each feed is asked for by a name of the page's; the stream's events come marked with it and go to that
// feed alone. The stream reconnected, every feed opens again and is asked for anew from the token of its copy as it is
// then: it goes on where it stopped. A feed the viewer refuses — it no longer knows the page's stream, restarted — and
// the stream is opened anew. So is a stream refused itself, the page of a proxy's error coming in its place while the viewer
// is off: the browser tries it no more, and it is tried again until it opens (retry.js). So is a stream that heard nothing,
// not even the viewer's pings, for a while before the page came back into sight: a phone's browser may not notice a stream
// gone while its app was away, the feeds standing still. A request the viewer does not answer says nothing of the stream,
// which may be well: a phone loses one under way. The feed is asked for again over the same stream.
// Over it too the viewer tells what changed of what the page shows (server/changes.js), where the page asked every few
// seconds whether anything had.
import { answerMs, isToCome, refusalIn, tellViewer } from './ask-viewer.js';
import { createRetry } from './retry.js';

/**
 * @typedef {{ addEventListener: (type: string, listener: (message: { data: string }) => void) => void, close: () => void, readonly readyState: number }} SourceLike
 *   — an EventSource
 * @typedef {{ session: string, agent?: string, tail?: number, from: () => string | undefined }} Wanted — the session and
 *   its subagent, how many of its latest entries it opens with, and the token of the copy it goes on from as the copy is
 *   when the feed is asked for — none: from its start
 * @typedef {{ on: (event: string, listener: (data: unknown) => void) => void, close: () => void }} FeedSource
 *   — a feed as an EventSource is to the page: "open" with { resumed } — whether it goes on from a copy — "error",
 *   and the viewer's events, their data read
 */

/** The events a feed is sent (server/stream.js). */
const feedEvents = ['entries', 'earlier', 'ready', 'reset', 'missing', 'cursor', 'session-status'];
/** What the viewer sends now and then over a stream that has nothing else to say (server/http.js: eventStream). */
const pingEvent = 'ping';
const open = 1;
const closed = 2;
/** How often it is tried in the end, whoever looks at the page waiting for it: the rest of the page hears of the viewer by it. */
const triedEveryMs = 5000;

/**
 * @typedef {object} HubParts
 * @property {string} page — the page's name for itself
 * @property {(url: string) => SourceLike} connect — opens an EventSource
 * @property {(path: string, body: Record<string, unknown>) => Promise<string | undefined>} post — tells the viewer; why it
 *   refuses, undefined once it agrees (ask-viewer.js: refusalIn)
 * @property {(resume: () => void, hide: () => void) => void} onBackInSight — calls the one as the page comes back into
 *   sight, the other as it goes out of it
 * @property {() => number} now — the page's clock
 * @property {number} silentMs — how long a stream that hears nothing is taken for gone: longer than the viewer's pings come
 *   apart
 * @property {Foreground} [foreground] - in a home-screen app: come back to, it checks that its stream delivers
 */

/**
 * @typedef {object} Foreground — the conversation a home-screen app shows
 * @property {() => string | undefined} session — its session, none while it shows no conversation
 * @property {number} timeoutMs — how long the check may take
 */

/**
 * The feeds of the page as its browser has them: over an EventSource.
 * @param {object} page
 * @param {boolean} page.isApp — it runs as an app, which a phone puts away and brings back
 * @param {() => string | undefined} page.openSession — the session it shows, none while it shows no conversation
 */
export function createBrowserFeedHub({ isApp, openSession }) {
  return createFeedHub({
    page: [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
    connect: (url) => new EventSource(url),
    post: async (path, body) => refusalIn(await tellViewer(path, body, { withinMs: answerMs })),
    ...(isApp ? { foreground: { session: openSession, timeoutMs: 1500 } } : {}),
    onBackInSight(resume, hide) {
      const look = () => (document.visibilityState === 'visible' ? resume() : hide());
      document.addEventListener('visibilitychange', look);
      if (!isApp) return;
      window.addEventListener('pagehide', hide);
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) look();
      });
      window.addEventListener('online', look);
    },
    now: () => Date.now(),
    // the viewer pings every 15 s
    silentMs: 25_000,
  });
}

/** @param {HubParts} parts */
export function createFeedHub({ page, connect, post, onBackInSight, now, silentMs, foreground }) {
  /** The feeds followed, by their names; asked: over once the viewer has heard that it is asked for, or is not told any more. */
  /** @type {Map<string, { wanted: Wanted, listeners: Map<string, ((data: unknown) => void)[]>, asked: Promise<void> }>} */
  const feeds = new Map();
  let named = 0;
  /** @type {SourceLike | undefined} */
  let source;
  /** The stream opened anew, it or a feed over it refused. */
  const retry = createRetry(replaceStream, { inSightMs: triedEveryMs });
  let checks = 0;
  /** @type {{ feed: string, check: string, timer: ReturnType<typeof setTimeout> } | undefined} */
  let pending;
  const cancelCheck = () => {
    if (pending === undefined) return;
    clearTimeout(pending.timer);
    pending = undefined;
  };
  /** When the stream last told anything, a ping too. */
  let heardAt = now();
  const isSilent = () => now() - heardAt > silentMs;
  /** The stream looked at once more, the page back in sight (resume). */
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let lookingAgain;
  /** Those told what changed of what the page shows (server/changes.js). */
  /** @type {((topics: readonly string[] | 'all', observed?: string) => void)[]} */
  const changeListeners = [];
  /**
   * Whether it is news to the page that its stream opens: it was open before, and what changed meanwhile went unheard, or it
   * failed to open, the viewer out of reach. At the first try it is none: the page has just asked for everything itself.
   */
  let isNews = false;
  // A watch reply can arrive after a replacement or a native reconnect of the same EventSource.
  let generation = 0;
  let interrupted = false;
  /** Whether the page needs its stream: a feed followed, or what changed listened for. */
  const needed = () => feeds.size > 0 || changeListeners.length > 0;
  const activeFeed = () => {
    const id = foreground?.session();
    if (id === undefined) return undefined;
    for (const [name, { wanted }] of feeds) {
      if (wanted.session === id && wanted.agent === undefined) return name;
    }
    return undefined;
  };

  /** How many hold what the feeds are told now (hold); what they are told meanwhile, in order. */
  let holding = 0;
  /** @type {(() => void)[]} */
  let told = [];
  /** @param {string} name @param {string} event @param {unknown} data */
  const tellNow = (name, event, data) => {
    for (const listener of feeds.get(name)?.listeners.get(event) ?? []) listener(data);
  };
  /** @param {string} name @param {string} event @param {unknown} data */
  const tell = (name, event, data) => {
    if (holding > 0) told.push(() => tellNow(name, event, data));
    else tellNow(name, event, data);
  };
  /** The feed asked for over the stream open now: opened, from the token of its copy as it is now. @param {string} name */
  const ask = (name) => {
    const feed = feeds.get(name);
    if (feed !== undefined) feed.asked = follow(name, feed.wanted);
  };
  /** @param {string} name @param {Wanted} feed */
  const follow = async (name, { from, ...wanted }) => {
    const requestedOn = generation;
    const isWanted = () => requestedOn === generation && feeds.has(name);
    tell(name, 'open', { resumed: from() !== undefined });
    const refusal = await untilHeard((isAgain) => {
      const token = from();
      // again: followed already, it goes on as it is. The answer alone was lost then, and what was sent since may be on its way
      return post('/api/feeds/watch', { page, feed: name, ...wanted, ...(token === undefined ? {} : { from: token }), ...(isAgain ? { again: true } : {}) });
    }, isWanted);
    if (refusal !== undefined && isWanted()) retry.later();
  };
  /** The feeds that the viewer is being told to let go of, by their names, and over which stream. @type {Map<string, number>} */
  const leaving = new Map();
  /** The viewer is to follow a feed no more: it is told so until it has heard, or until another stream lets go of all. @param {string} name */
  const letGoOf = async (name) => {
    const toldOn = generation;
    if (leaving.get(name) === toldOn) return;
    leaving.set(name, toldOn);
    await untilHeard(() => post('/api/feeds/unwatch', { page, feed: name }), () => toldOn === generation);
    if (leaving.get(name) === toldOn) leaving.delete(name);
  };
  /** The page's stream, opened if it is not: one refused is opened anew at once, now that it is wanted for something more. */
  const stream = () => {
    if (source !== undefined && source.readyState !== closed) return source;
    if (source !== undefined) retry.stop();
    cancelCheck();
    const opened = connect(`/api/feeds?${new URLSearchParams({ page })}`);
    generation++;
    source = opened;
    interrupted = false;
    heardAt = now();
    /** @param {string} type @param {(message: { data: string }) => void} receive */
    const listen = (type, receive) => opened.addEventListener(type, (message) => {
      if (source === opened) receive(message);
    });
    listen('open', () => {
      generation++;
      cancelCheck();
      retry.stop();
      interrupted = false;
      heardAt = now();
      const active = activeFeed();
      if (active !== undefined) ask(active);
      if (isNews) for (const listener of changeListeners) listener('all');
      isNews = true;
      for (const name of feeds.keys()) if (name !== active) ask(name);
    });
    listen('changed', (message) => {
      heardAt = now();
      /** @type {unknown} */
      const told = JSON.parse(message.data);
      const topics = told !== null && typeof told === 'object' && 'topics' in told && Array.isArray(told.topics) ? told.topics.filter((topic) => typeof topic === 'string') : [];
      const observed = told !== null && typeof told === 'object' && 'observed' in told && typeof told.observed === 'string' ? told.observed : undefined;
      for (const listener of changeListeners) listener(topics, observed);
    });
    listen(pingEvent, (message) => {
      heardAt = now();
      if (pending && message.data === JSON.stringify(pending.check)) cancelCheck();
    });
    listen('error', () => {
      interrupted = true;
      isNews = true;
      for (const name of feeds.keys()) tell(name, 'error', null);
      if (opened.readyState === closed) retry.later();
    });
    for (const event of feedEvents) {
      listen(event, (message) => {
        heardAt = now();
        /** @type {unknown} */
        const told = JSON.parse(message.data);
        if (told === null || typeof told !== 'object' || !('feed' in told) || typeof told.feed !== 'string' || !('data' in told)) return;
        if (feeds.has(told.feed)) tell(told.feed, event, told.data);
        // a request for it that was given up came later than the word that lets go of it: the viewer follows it for nobody
        else void letGoOf(told.feed);
      });
    }
    return opened;
  };
  function replaceStream() {
    cancelCheck();
    source?.close();
    source = undefined;
    if (needed()) stream();
  }
  const reconnect = () => {
    retry.stop();
    replaceStream();
    for (const name of feeds.keys()) tell(name, 'error', null);
  };
  const resume = () => {
    clearTimeout(lookingAgain);
    if (source === undefined || !needed()) return;
    const stalled = foreground !== undefined && interrupted && source.readyState !== open;
    if (source.readyState === closed || isSilent() || stalled) return reconnect();
    if (foreground === undefined) {
      // gone unnoticed a moment ago, it says nothing more: looked at again once a ping is overdue
      lookingAgain = setTimeout(() => {
        if (isSilent()) reconnect();
      }, heardAt + silentMs + 1 - now());
      return;
    }
    const feed = activeFeed();
    if (feed === undefined || pending || source.readyState !== open) return;
    // Queued heartbeats can arrive after the phone wakes. Only a new echo confirms delivery.
    const check = String(++checks);
    pending = { feed, check, timer: setTimeout(reconnect, foreground.timeoutMs) };
    void post('/api/feeds/probe', { page, feed, check }).then((refusal) => {
      if (refusal !== undefined && pending?.check === check) reconnect();
    });
  };
  onBackInSight(resume, () => {
    interrupted = true;
    clearTimeout(lookingAgain);
    cancelCheck();
  });

  return {
    /**
     * What the feeds are told held until let go, each in its order: a feed laid out as it comes — hundreds of entries
     * on opening — holds the page up, and while a feed is swiped to the tab beside it is not to stand still.
     * @returns {() => void} — lets go; what was held is told then, once, the last holder let go
     */
    hold() {
      holding += 1;
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holding -= 1;
        if (holding > 0) return;
        const waiting = told;
        told = [];
        for (const one of waiting) one();
      };
    },
    /**
     * What changed of what the page shows — herdr's tabs, the answers seen, the sessions — as the viewer tells it over
     * the page's stream, opened for it with no feed followed: their names; or, the stream opened again or after it failed
     * to, that all may have.
     * @param {(topics: readonly string[] | 'all', observed?: string) => void} listener
     * @returns {() => void} — stops it hearing: its session put away
     */
    onChanged(listener) {
      changeListeners.push(listener);
      stream();
      return () => {
        const at = changeListeners.indexOf(listener);
        if (at >= 0) changeListeners.splice(at, 1);
      };
    },
    /**
     * A session's feed, followed over the page's stream.
     * @param {Wanted} wanted
     * @returns {FeedSource}
     */
    open(wanted) {
      const name = `f${++named}`;
      feeds.set(name, { wanted, listeners: new Map(), asked: Promise.resolve() });
      // asked for once the listeners are on: at once over a stream open already, else once it opens
      if (stream().readyState === open) queueMicrotask(() => ask(name));
      return {
        on(event, listener) {
          const listeners = feeds.get(name)?.listeners;
          listeners?.set(event, [...(listeners.get(event) ?? []), listener]);
        },
        close() {
          const feed = feeds.get(name);
          if (feed === undefined) return;
          feeds.delete(name);
          if (pending?.feed === name) cancelCheck();
          // only then: the two requests go each by a way of its own, and with this one there first the viewer would follow the feed
          // until it had something to tell of it
          void feed.asked.then(() => letGoOf(name));
        },
      };
    },
  };
}

/**
 * Tells the viewer something until it has heard it: again, after a while, when it does not answer or fails at it.
 * @param {(isAgain: boolean) => Promise<string | undefined>} tell — why the viewer refuses it, undefined once it agrees
 * @param {() => boolean} isStillSo — whether it is to be told again
 * @returns {Promise<string | undefined>} — once that is over: why the viewer refused it, if it did
 */
function untilHeard(tell, isStillSo) {
  return new Promise((resolve) => {
    /** @param {boolean} isAgain */
    const attempt = async (isAgain) => {
      const refusal = await tell(isAgain);
      if (isToCome(refusal) && isStillSo()) retry.later();
      else resolve(refusal);
    };
    const retry = createRetry(() => (isStillSo() ? void attempt(true) : resolve(undefined)));
    void attempt(false);
  });
}
