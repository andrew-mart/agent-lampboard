// The line between a page under test and its viewer in memory (memory-viewer.js), as a browser gives it to the page: its
// requests and its streams. A test holds answers back, or has them come piece by piece, as a slow link does, gives others in
// their place, or takes the viewer out of the page's reach. A request the viewer does not know, or cannot read, is a slip of the page's: its test
// fails of it (page.js).
import { createHash } from 'node:crypto';
import { isSessionId } from '../public/model/ids.js';

const origin = 'http://localhost/';
/** Where the page's files are here: its modules, run in Node, ask for one by this address, not by the viewer's. */
const pageFolder = new URL('../public/', import.meta.url);
/** An answer is this many turns of the event loop on its way at most. */
const turnsAtMost = 8;
/** How often the viewer says over a stream that it is there, with nothing else to tell (server/http.js: eventStream). */
export const pingEveryMs = 15_000;

/**
 * @typedef {{ request: string, query: Readonly<Record<string, string>>, body: Readonly<Record<string, unknown>>, changeId?: string }} Asked —
 *   what the page asked the viewer; request: its method and path, "GET /api/sessions"; changeId: of a change, the id that it is
 *   made once under
 * @typedef {(asked: Asked) => unknown} Reply — what the viewer answers: JSON or a refusal; nothing where it cannot read
 *   what it is asked, which the server refuses in plain words (server/app.js)
 */

/** What comes for a request: JSON, or plain words where there is none, and the status it comes with. */
class Answer {
  /** @param {unknown} json @param {number} [status] */
  constructor(json, status = 200) {
    this.json = json;
    this.status = status;
  }
}

/**
 * A refusal with the status the server gives it.
 * @param {string | undefined} error — the reason, none where the server tells none @param {number} status
 */
export const refusal = (error, status) => new Answer({ ok: false, error }, status);
/** A refusal that tells more than its reason. @param {Readonly<Record<string, unknown>>} told @param {number} status */
export const refusalWith = (told, status) => new Answer({ ok: false, ...told }, status);
/** Nothing there of what the page named: said in plain words. */
export const notFound = new Answer(undefined, 404);
/** What the viewer failed at, a file of its own it cannot read, say: why, in plain words. */
export const failed = new Answer(undefined, 500);

/**
 * A reply about a session: asked of none, it cannot be given.
 * @param {(session: string, asked: Asked) => unknown} reply
 * @returns {Reply}
 */
export const ofSession = (reply) => (asked) => {
  const session = asked.query.session ?? asked.body.session;
  return isSessionId(session) ? reply(session, asked) : undefined;
};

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
 * @param {{
 *   replies: Readonly<Record<string, Reply>>,
 *   streams: Readonly<Record<string, (stream: Stream) => void>>,
 *   settled: () => Promise<void>,
 *   order: string,
 * }} viewer — replies: by the request, all that the viewer answers; streams: by the path, what each starts with; settled:
 *   once the page has done with what it was told; order: a name for the order the answers come in, the same for the same
 *   name
 */
export function createMemoryLine({ replies, streams: starts, settled, order }) {
  /** @type {Asked[]} */
  const asked = [];
  /** What is wrong with what the page asked, each once. @type {Set<string>} */
  const slips = new Set();
  /** The answers a test gives in place of the viewer's, by the request; left: how often each is given still. */
  /** @type {Map<string, { answer: Answer, left: number }>} */
  const given = new Map();
  /**
   * The answers held back, by the request, and what lets them go; left: how many more are to be held.
   * @type {Map<string, { released: Promise<void>, letGo: () => void, left: number }>}
   */
  const held = new Map();
  /** The requests whose answers come piece by piece. @type {Set<string>} */
  const slowly = new Set();
  /** Those answers that have begun to come and not ended. @type {Set<InPieces>} */
  const coming = new Set();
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
  /** The requests whose answers the page waits for, by their names: one it gave up is none of them. @type {string[]} */
  let waitedFor = [];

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
  /** The changes made, each by its session and its id. @type {Set<string>} */
  const made = new Set();
  /** The viewer's own answer. @param {Asked} one @returns {Answer} */
  const ownAnswerTo = (one) => {
    const { request, query, body, changeId } = one;
    const change = changeId === undefined ? undefined : `${body.session} ${changeId}`;
    // told again, a change is not made again: what is asked at the same address is its answer (server/app.js: takeOnce)
    if (change !== undefined && made.has(change)) return ownAnswerTo({ request: request.replace('POST', 'GET'), query: { ...query, session: String(body.session) }, body: {} });
    const reply = replies[request];
    if (reply === undefined) {
      slips.add(`It asked for ${request}, which the viewer in memory does not answer`);
      return new Answer(undefined, 404);
    }
    const told = reply(one);
    if (told === undefined) slips.add(`It asked for ${request} in a way the viewer cannot read: ${JSON.stringify({ ...query, ...body })}`);
    const answer = told instanceof Answer ? told : new Answer(told, told === undefined ? 400 : 200);
    if (change !== undefined && answer.status === 200) made.add(change);
    return answer;
  };
  /** @param {Asked} one */
  const answerTo = (one) => {
    const instead = given.get(one.request);
    if (instead === undefined || instead.left === 0) return ownAnswerTo(one);
    instead.left -= 1;
    // an order that a test answers is not carried out; a question is put to the viewer all the same, for it to be read
    if (one.request.startsWith('GET ')) ownAnswerTo(one);
    return instead.answer;
  };
  /** @param {Stream} stream */
  const connect = (stream) => {
    const { pathname, searchParams } = stream.url;
    const start = starts[pathname];
    if (answeredInPlace !== undefined) return stream.refused();
    if (!isInReach) return stream.lost();
    if (start === undefined) {
      slips.add(`It asked for GET ${pathname}, a stream the viewer in memory does not have`);
      return stream.refused();
    }
    if (stream.readyState === 0) asked.push({ request: `GET ${pathname}`, query: Object.fromEntries(searchParams), body: {} });
    stream.connected();
    if (stream.readyState === 1) start(stream);
  };
  /** A request as a test names it: nothing would ever come of one the viewer does not answer. @param {string} request */
  const named = (request) => {
    const [method, path = ''] = request.split(' ');
    if (request in replies || (method === 'GET' && path in starts)) return request;
    throw new Error(`The viewer in memory does not answer ${request}`);
  };
  const disconnect = () => {
    pages += 1;
    waitedFor = [];
    for (const stream of streams) stream.close();
    streams.clear();
  };

  return {
    /**
     * A page's ways to reach the viewer, by the names a browser has for them; the page before it is cut off.
     * @param {{ ofBuild: string }} page — of the build the viewer serves
     */
    connect({ ofBuild }) {
      disconnect();
      build = ofBuild;
      const page = pages;
      /** @param {string} address @param {RequestInit} init @returns {Promise<Response>} */
      const ask = async (address, { method = 'GET', body, headers, signal }) => {
        const url = new URL(address, origin);
        const isTaken = method === 'GET' || isFromThePage(new Headers(headers));
        const changeId = new Headers(headers).get('X-Viewer-Change');
        /** @type {Asked} */
        const one = {
          request: `${method} ${pathOf(url)}`,
          query: Object.fromEntries(url.searchParams),
          body: body === undefined ? {} : JSON.parse(String(body)),
          ...(changeId === null ? {} : { changeId }),
        };
        if (isInReach && isTaken) asked.push(one);
        await onItsWay();
        if (answeredInPlace !== undefined) return new Response('<!doctype html><title>Not the viewer</title>', { status: answeredInPlace });
        if (!isInReach) throw new TypeError('Failed to fetch');
        if (!isTaken) {
          slips.add(`It asked for ${one.request} without saying that it is the page of the viewer`);
          return new Response('Forbidden: request did not come from the viewer page', { status: 403 });
        }
        const ofViewer = { 'X-Viewer-Build': build };
        const { json, status } = answerTo(one);
        await letThrough(one.request);
        await onItsWay(turnsOf(one.request));
        if (page !== pages) return new Promise(() => undefined);
        if (!isInReach) throw new TypeError('Failed to fetch');
        if (json === undefined) return new Response('Refused', { status, headers: ofViewer });
        if (!slowly.has(one.request)) return Response.json(json, { status, headers: ofViewer });
        const answer = inPieces(JSON.stringify(json));
        coming.add(answer);
        signal?.addEventListener('abort', () => void (coming.delete(answer) && answer.breakOff(signal.reason)));
        return new Response(answer.body, { status, headers: { ...ofViewer, 'Content-Type': 'application/json' } });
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
        async fetch(address, init = {}) {
          const request = `${init.method ?? 'GET'} ${pathOf(new URL(address, origin))}`;
          waitedFor.push(request);
          try {
            return await unlessGivenUp(ask(address, init), init.signal);
          } finally {
            waitedFor.splice(waitedFor.indexOf(request), 1);
          }
        },
      };
    },
    /** The page is gone: its streams are closed, nothing it asked for is answered any more. */
    disconnect,
    slips,
    /** The requests the viewer answers. */
    requests: Object.keys(replies),
    /** Whether an answer is on its way, one held back aside. */
    isAnswering: () => answersOnTheirWay > 0,
    isInReach: () => isInReach,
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
      asked: (request) => asked.filter((one) => one.request === named(request)),
      /** The requests the page still waits to be answered, each as often as it does. */
      waitedFor: () => waitedFor.toSorted(),
      /** The streams the page has open to it, by their paths. */
      streams: () => [...streams].filter((stream) => stream.readyState === 1).map((stream) => stream.url.pathname),
      /**
       * A request answered so from now on, whatever the viewer knows.
       * @param {string} request @param {unknown} answer — none: in plain words
       * @param {{ status?: number, times?: number }} [how] - times: so many times, the viewer answering itself after
       */
      answers: (request, answer, { status = 200, times = Number.POSITIVE_INFINITY } = {}) =>
        void given.set(named(request), { answer: new Answer(answer, status), left: times }),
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
        held.set(named(request), { released, letGo, left: times });
      },
      /** The answers held back come, and those after them at once. @param {string} request */
      async release(request) {
        held.get(request)?.letGo();
        held.delete(request);
        await settled();
      },
      /**
       * The answers to these requests come over a slow line from now on: their heads at once, a piece more of each as the test
       * says so, all that is left as the line is fast again.
       * @param {readonly string[]} requests
       */
      isSlow(requests) {
        for (const request of requests) slowly.add(named(request));
      },
      /** A piece more comes of each answer that has begun to. */
      async sendsMore() {
        for (const answer of coming) answer.more();
        await settled();
      },
      async isFastAgain() {
        slowly.clear();
        for (const answer of coming) answer.rest();
        coming.clear();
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
 * @typedef {object} InPieces — an answer that comes piece by piece
 * @property {ReadableStream<Uint8Array<ArrayBuffer>>} body
 * @property {() => void} more — a character of it
 * @property {() => void} rest — all that is left
 * @property {(reason: unknown) => void} breakOff — no more of it comes
 */

/** @param {string} text @returns {InPieces} */
function inPieces(text) {
  const bytes = new TextEncoder().encode(text);
  let sent = 0;
  const { readable, writable } = new TransformStream();
  const line = writable.getWriter();
  /** What the page has given up it does not read. @param {Promise<void>} sending */
  const send = (sending) => void sending.catch(() => undefined);
  return {
    body: readable,
    more() {
      send(line.write(bytes.slice(sent, sent + 1)));
      sent += 1;
    },
    rest() {
      send(line.write(bytes.slice(sent)));
      send(line.close());
    },
    breakOff: (reason) => send(line.abort(reason)),
  };
}

/** Whether a write comes from a page of the viewer's own: it takes no other (server/app.js: takeTold). @param {Headers} headers */
function isFromThePage(headers) {
  return headers.get('X-Viewer') === '1' && headers.get('Content-Type')?.startsWith('application/json') === true;
}

/** Where at the viewer an address of the page's is. @param {URL} address */
function pathOf({ href, pathname }) {
  return href.startsWith(pageFolder.href) ? pathname.slice(pageFolder.pathname.length - 1) : pathname;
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
