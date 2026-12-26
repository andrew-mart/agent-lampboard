// The line between a page under test and its viewer in memory (memory-viewer.js), as a browser gives it to the page: its
// requests and its streams. A test holds answers back, as a slow link does, gives others in their place, or takes the
// viewer out of the page's reach.
import { createHash } from 'node:crypto';

const origin = 'http://localhost/';
/** An answer is this many turns of the event loop on its way at most. */
const turnsAtMost = 8;
/** How often the viewer says over a stream that it is there, with nothing else to tell (server/app.js: eventStream). */
export const pingEveryMs = 15_000;

/**
 * @typedef {{ request: string, query: Readonly<Record<string, string>>, body: Readonly<Record<string, unknown>> }} Asked — what
 *   the page asked the viewer; request: its method and path, "GET /api/sessions"
 */

/** What comes for a request: JSON — none where the viewer has no answer to it — and the status it comes with. */
class Answer {
  /** @param {unknown} json @param {number} [status] */
  constructor(json, status = 200) {
    this.json = json;
    this.status = status;
  }
}

/** A refusal the viewer explains, with the status the server gives it. @param {string} error @param {number} status */
export const refusal = (error, status) => new Answer({ ok: false, error }, status);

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
 * @param {{ reply: (asked: Asked) => unknown, onConnected: (stream: Stream) => void, settled: () => Promise<void>, order: string }} parts —
 *   reply: what the viewer answers: JSON, a refusal, or none where it has nothing at the address or cannot read what it is
 *   told; onConnected: a stream of the page's just opened; settled: once the page has done with what it was told; order: a
 *   name for the order the answers come in, the same for the same name
 */
export function createMemoryLine({ reply, onConnected, settled, order }) {
  /** @type {Asked[]} */
  const asked = [];
  /** The answers a test gives in place of the viewer's, by the request. @type {Map<string, Answer>} */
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

  /** Nothing comes at once: so many turns of the event loop go by first. @param {number} [turns] */
  const onItsWay = async (turns = 1) => {
    answersOnTheirWay += 1;
    for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    answersOnTheirWay -= 1;
  };
  /** How often each thing was sent over the line, by its name. @type {Map<string, number>} */
  const sent = new Map();
  /**
   * How long it is on its way: each time another while, as over a real line, one answer overtaking another. The while goes by
   * the order's name, what is sent and how often it was sent — by nothing a busy machine changes: a test hears its answers
   * in the same order each time it runs.
   * @param {string} what
   */
  const turnsOf = (what) => {
    const nth = (sent.get(what) ?? 0) + 1;
    sent.set(what, nth);
    const drawn = createHash('sha1').update(`${order} ${what} ${nth}`).digest().readUInt16BE();
    return 1 + (drawn % turnsAtMost);
  };
  /** Until an answer is let through: at once, unless a test holds it back. @param {string} request */
  const letThrough = async (request) => {
    const holding = held.get(request);
    if (holding === undefined || holding.left === 0) return;
    holding.left -= 1;
    await holding.released;
  };
  /** @param {Asked} one */
  const answerTo = (one) => {
    const told = given.get(one.request) ?? reply(one);
    return told instanceof Answer ? told : new Answer(told);
  };
  /** @param {Stream} stream */
  const connect = (stream) => {
    if (answeredInPlace !== undefined) return stream.refused();
    if (!isInReach) return stream.lost();
    if (stream.readyState === 0) asked.push({ request: `GET ${stream.url.pathname}`, query: Object.fromEntries(stream.url.searchParams), body: {} });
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
      const ask = async (address, { method = 'GET', body, headers }) => {
        const { pathname, searchParams } = new URL(address, origin);
        const isTaken = method === 'GET' || isFromThePage(new Headers(headers));
        /** @type {Asked} */
        const one = {
          request: `${method} ${pathname}`,
          query: Object.fromEntries(searchParams),
          body: body === undefined ? {} : JSON.parse(String(body)),
        };
        if (isInReach && isTaken) asked.push(one);
        await onItsWay();
        if (answeredInPlace !== undefined) return new Response('<!doctype html><title>Not the viewer</title>', { status: answeredInPlace });
        if (!isInReach) throw new TypeError('Failed to fetch');
        if (!isTaken) return new Response('Forbidden: request did not come from the viewer page', { status: 403 });
        const ofViewer = { 'X-Viewer-Build': build };
        if (one.request === 'GET /') return new Response(html, { headers: ofViewer });
        const { json, status } = answerTo(one);
        await letThrough(one.request);
        await onItsWay(turnsOf(one.request));
        if (page !== pages) return new Promise(() => undefined);
        if (!isInReach) throw new TypeError('Failed to fetch');
        return json === undefined ? new Response('Not found', { status: 404, headers: ofViewer }) : Response.json(json, { status, headers: ofViewer });
      };
      return {
        EventSource: class extends Stream {
          /** @param {string} address */
          constructor(address) {
            super(address);
            streams.add(this);
            void onItsWay(turnsOf(this.url.pathname)).then(() => connect(this));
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
    /** A word over every stream that is open: the page tells by it a stream gone from a quiet one. */
    ping() {
      for (const stream of streams) stream.tell('ping');
    },
    /** Sent over every stream the page has open at a path. @param {string} path @param {string} event @param {unknown} data */
    tellAll(path, event, data) {
      for (const stream of streams) if (stream.url.pathname === path) stream.tell(event, data);
    },
    /** The stream of a page's feeds, by the page's name for itself. @param {unknown} name */
    streamOf: (name) => [...streams].find((stream) => stream.readyState === 1 && stream.url.searchParams.get('page') === name),

    /** What a test does with the line. */
    byTest: {
      /** What the page asked so far, in order, and the viewer took, its streams too. @param {string} request — "GET /api/sessions" */
      asked: (request) => asked.filter((one) => one.request === request),
      /** The streams the page has open to it, by their paths. */
      streams: () => [...streams].filter((stream) => stream.readyState === 1).map((stream) => stream.url.pathname),
      /**
       * A request answered so from now on, whatever the viewer knows.
       * @param {string} request @param {unknown} answer @param {{ status?: number }} [how]
       */
      answers: (request, answer, { status = 200 } = {}) => void given.set(request, new Answer(answer, status)),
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
      /** The viewer is updated: it serves a page of another build from now on. */
      isUpdated() {
        build = `${build}0`;
      },
    },
  };
}

/** Whether a write comes from a page of the viewer's own: it takes no other (server/app.js: handleWrite). @param {Headers} headers */
function isFromThePage(headers) {
  return headers.get('X-Viewer') === '1' && headers.get('Content-Type')?.startsWith('application/json') === true;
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
