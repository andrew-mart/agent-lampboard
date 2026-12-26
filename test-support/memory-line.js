// The line between a page under test and its viewer in memory (memory-viewer.js), as a browser gives it to the page: its
// requests and its streams. A test holds answers back, as a slow link does, gives others in their place, or takes the
// viewer out of the page's reach.

const origin = 'http://localhost/';

/**
 * @typedef {{ request: string, query: Readonly<Record<string, string>>, body: Readonly<Record<string, unknown>> }} Asked — what
 *   the page asked the viewer; request: its method and path, "GET /api/sessions"
 */

/** A stream from the viewer, as a browser's EventSource. */
export class Stream {
  /** As EventSource counts: 0 — connecting, 1 — open, 2 — closed. */
  readyState = 0;
  /** Gone, and the browser has not noticed: what the viewer sends over it does not come. */
  isDead = false;
  /** @type {Map<string, ((message: { data: string }) => void)[]>} */
  #listeners = new Map();
  /** @param {string} address */
  constructor(address) {
    this.url = new URL(address, origin);
  }
  /** @param {string} event @param {(message: { data: string }) => void} listener */
  addEventListener(event, listener) {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener]);
  }
  close() {
    this.readyState = 2;
  }
  /** Connected, the first time or again. */
  connected() {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.#emit('open', null);
  }
  /** The viewer lost: the browser goes on trying to reach it. */
  lost() {
    if (this.readyState === 2) return;
    this.readyState = 0;
    this.#emit('error', null);
  }
  /** A page in place of the stream: the browser takes it for refused, and does not try again. */
  refused() {
    if (this.readyState === 2) return;
    this.readyState = 2;
    this.#emit('error', null);
  }
  /** What the viewer sends over it, while it is open. @param {string} event @param {unknown} [data] */
  tell(event, data = null) {
    if (this.readyState === 1 && !this.isDead) this.#emit(event, data);
  }
  /** @param {string} event @param {unknown} data */
  #emit(event, data) {
    for (const listener of this.#listeners.get(event) ?? []) listener({ data: JSON.stringify(data) });
  }
}

/**
 * @param {{ reply: (asked: Asked) => unknown, onConnected: (stream: Stream) => void, settled: () => Promise<void> }} parts —
 *   reply: what the viewer answers, none where it has nothing at the address; onConnected: a stream of the page's just
 *   opened; settled: once the page has done with what it was told
 */
export function createMemoryLine({ reply, onConnected, settled }) {
  /** @type {Asked[]} */
  const asked = [];
  /** The answers a test gives in place of the viewer's, by the request. @type {Map<string, { answer: unknown, status: number }>} */
  const given = new Map();
  /**
   * The answers held back, by the request, and what lets them go; left: how many more are to be held.
   * @type {Map<string, { released: Promise<void>, letGo: () => void, left: number }>}
   */
  const held = new Map();
  /** The page's streams, connecting and open. @type {Set<Stream>} */
  const streams = new Set();
  /** Whether the viewer is in reach: its computer may be off. */
  let isInReach = true;
  /** The status that something in front of the viewer answers with in its place, a page of its own: a login, a proxy. */
  /** @type {number | undefined} */
  let answeredInPlace;
  /** The pages connected so far: what one before the last asked for is answered no more. */
  let pages = 0;
  /** The build of the page the viewer serves. */
  let build = '';
  let answersOnTheirWay = 0;

  /** Nothing comes at once: a turn of the event loop goes by first. */
  const onItsWay = async () => {
    answersOnTheirWay += 1;
    await new Promise((resolve) => setImmediate(resolve));
    answersOnTheirWay -= 1;
  };
  /** Until an answer is let through: at once, unless a test holds it back. @param {string} request */
  const letThrough = async (request) => {
    const holding = held.get(request);
    if (holding === undefined || holding.left === 0) return;
    holding.left -= 1;
    await holding.released;
  };
  /** @param {Stream} stream */
  const connect = (stream) => {
    if (answeredInPlace !== undefined) return stream.refused();
    if (!isInReach) return stream.lost();
    stream.connected();
    if (stream.readyState === 1) onConnected(stream);
  };
  const disconnect = () => {
    pages += 1;
    for (const stream of streams) stream.close();
    streams.clear();
  };

  return {
    /**
     * A page's ways to reach the viewer, by the names a browser has for them; the page before it is cut off.
     * @param {{ html: string, ofBuild: string }} page — as the viewer serves it
     */
    connect({ html, ofBuild }) {
      disconnect();
      build = ofBuild;
      const page = pages;
      /** @param {string} address @param {RequestInit} init @returns {Promise<Response>} */
      const ask = async (address, { method = 'GET', body }) => {
        const { pathname, searchParams } = new URL(address, origin);
        /** @type {Asked} */
        const one = {
          request: `${method} ${pathname}`,
          query: Object.fromEntries(searchParams),
          body: body === undefined ? {} : JSON.parse(String(body)),
        };
        if (isInReach) asked.push(one);
        await onItsWay();
        if (answeredInPlace !== undefined) return new Response('<!doctype html><title>Not the viewer</title>', { status: answeredInPlace });
        if (!isInReach) throw new TypeError('Failed to fetch');
        const { answer, status } = given.get(one.request) ?? { answer: reply(one), status: 200 };
        await letThrough(one.request);
        if (page !== pages) return new Promise(() => undefined);
        const headers = { 'X-Viewer-Build': build };
        if (one.request === 'GET /') return new Response(html, { headers });
        return answer === undefined ? new Response('Not found', { status: 404, headers }) : Response.json(answer, { status, headers });
      };
      return {
        EventSource: class extends Stream {
          /** @param {string} address */
          constructor(address) {
            super(address);
            streams.add(this);
            void onItsWay().then(() => connect(this));
          }
        },
        /** @param {string} address @param {RequestInit} [init] */
        fetch: (address, init = {}) => unlessGivenUp(ask(address, init), init.signal),
      };
    },
    /** The page is gone: its streams are closed, nothing it asked for is answered any more. */
    disconnect,
    /** Whether an answer is on its way, one held back aside. */
    isAnswering: () => answersOnTheirWay > 0,
    /** Sent over every stream the page has open at a path. @param {string} path @param {string} event @param {unknown} data */
    tellAll(path, event, data) {
      for (const stream of streams) if (stream.url.pathname === path) stream.tell(event, data);
    },
    /** The stream of a page's feeds, by the page's name for itself. @param {unknown} name */
    streamOf: (name) => [...streams].find((stream) => stream.readyState === 1 && stream.url.searchParams.get('page') === name),

    /** What a test does with the line. */
    byTest: {
      /** What the page asked so far, in order. @param {string} request — "GET /api/sessions" */
      asked: (request) => asked.filter((one) => one.request === request),
      /** The streams the page has open to it, by their paths. */
      streams: () => [...streams].filter((stream) => stream.readyState === 1).map((stream) => stream.url.pathname),
      /**
       * A request answered so from now on, whatever the viewer knows.
       * @param {string} request @param {unknown} answer @param {{ status?: number }} [how]
       */
      answers: (request, answer, { status = 200 } = {}) => void given.set(request, { answer, status }),
      /**
       * The answers to a request held back from now on, as over a slow link: each tells what was so as it was asked.
       * @param {string} request @param {{ times?: number }} [how] - times: so many of them, those after coming at once
       */
      hold(request, { times = Number.POSITIVE_INFINITY } = {}) {
        /** @type {() => void} */
        let letGo = () => undefined;
        /** @type {Promise<void>} */
        const released = new Promise((resolve) => {
          letGo = resolve;
        });
        held.set(request, { released, letGo, left: times });
      },
      /** The answers held back come, and those after them at once. @param {string} request */
      async release(request) {
        held.get(request)?.letGo();
        held.delete(request);
        await settled();
      },
      /**
       * Out of the page's reach: nothing it asks is answered, its streams are lost — or, behind a proxy, that one's page of
       * an error comes for whatever it asks.
       * @param {{ isBehindProxy?: boolean }} [how]
       */
      async leaves({ isBehindProxy = false } = {}) {
        isInReach = false;
        if (isBehindProxy) answeredInPlace = 502;
        for (const stream of streams) {
          if (isBehindProxy) stream.refused();
          else stream.lost();
        }
        await settled();
      },
      /** In reach again: the browser connects the page's streams anew. */
      async comesBack() {
        isInReach = true;
        answeredInPlace = undefined;
        streams.forEach(connect);
        await settled();
      },
      /** A login in front of the viewer has run out: whatever the page asks from now on, a page to log in comes for it. */
      signsOut: () => void (answeredInPlace = 200),
      /** The streams open now go dead unnoticed, as a phone lets go of them with the page out of sight. */
      dropsStreams() {
        for (const stream of streams) stream.isDead = true;
      },
      /** Said over the streams the page has at a path. @param {string} path @param {string} event @param {unknown} data */
      async says(path, event, data) {
        for (const stream of streams) if (stream.url.pathname === path) stream.tell(event, data);
        await settled();
      },
      /** The streams the page has at a path are refused, a page in their place; one opened after that is not. @param {string} path */
      async refusesStream(path) {
        for (const stream of streams) if (stream.url.pathname === path) stream.refused();
        await settled();
      },
      /** The viewer is updated: it serves a page of another build from now on. */
      isUpdated() {
        build = `${build}0`;
      },
    },
  };
}

/**
 * An answer waited for until the page gives the question up.
 * @template T
 * @param {Promise<T>} answer @param {AbortSignal | null | undefined} signal
 * @returns {Promise<T>}
 */
function unlessGivenUp(answer, signal) {
  if (signal === null || signal === undefined) return answer;
  /** @type {Promise<never>} */
  const givenUp = new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  return Promise.race([givenUp, answer]);
}
