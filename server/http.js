// @ts-check
// What every address needs of HTTP: a request's body read, a reply sent — JSON, a picture, a refusal, a stream of events —
// gzipped for who takes it, and not sent again to who has it. What is answered at which address is told in api/.
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { constants as zlibConstants, createGzip, gzip } from 'node:zlib';
import { isRecord } from '../public/model/narrow.js';

/**
 * @typedef {import('node:http').IncomingMessage} IncomingMessage
 * @typedef {import('node:http').ServerResponse} ServerResponse
 */

/**
 * What a group of addresses answers, each by its address; one that ends in a star is asked with anything after it.
 * @typedef {object} Addresses
 * @property {Answers<Asked>} [get] A page of any site may have these carried out, and only cannot read the answer: so none of
 *   them changes anything.
 * @property {Answers<Told>} [post] JSON, from a page of the viewer's own.
 * @property {Answers<Asked>} [bytes] Bytes as they are, from a page of the viewer's own as well.
 * @property {{ get?: Answers<Asked & OfSession>, post?: Answers<Told & OfSession> }} [ofSession] The same about a session:
 *   ?session= names it, or a field of the JSON.
 * @property {Readonly<Record<string, number>>} [maxBytes] How much may be told where that is more than usual.
 * @property {Answers<Asked>} [any] Whatever the method and whoever asks: the group looks at that itself.
 * @property {Answers<AskedSocket>} [sockets] A connection that is to go on as a socket, from a page of the viewer's own.
 * @property {Topics} [topics] What every page shows of all this. A page asks for it when it is told that it changed.
 * @property {() => void} [close] What the group has going ends with the server.
 */
/** @template Request @typedef {Readonly<Record<string, (asked: Request) => Promise<void> | void>>} Answers */
/**
 * What each topic is now, by the name a page is told of it by (changes.js): what a page gets that asks, or what changes with
 * that.
 * @typedef {Readonly<Record<string, (read: () => ReturnType<import('./sessions.js').SessionIndex['snapshot']>) => Promise<unknown>>>} Topics
 *   — read: the sessions, listed once for all the topics of a look
 */

/**
 * A request that may be answered: who sent it was looked at before (app.js).
 * @typedef {object} Asked
 * @property {URL} url
 * @property {string} rest What follows the address where that ends in a star.
 * @property {IncomingMessage} request
 * @property {ServerResponse} response
 *
 * @typedef {Asked & { body: unknown }} Told — body: the JSON told; undefined for what is none
 * @typedef {{ session: string }} OfSession — its id, in the shape of one
 * @typedef {Omit<Asked, 'response'> & { socket: import('node:stream').Duplex, head: Buffer }} AskedSocket — head: what came of
 *   the socket's own with the request
 */

/**
 * A refusal in plain words.
 * @param {ServerResponse} response
 * @param {number} status
 * @param {string} words
 */
export function refuse(response, status, words) {
  response.writeHead(status).end(words);
}

/**
 * Refuses what a page of another site could have sent. Nothing is taken of it.
 * @param {Pick<Asked, 'request' | 'response'>} asked
 */
export function refuseStranger({ request, response }) {
  request.resume();
  refuse(response, 403, 'Forbidden: request did not come from the viewer page');
}

/**
 * Refuses a request to go on as a WebSocket.
 * @param {import('node:stream').Duplex} socket
 * @param {'403 Forbidden' | '404 Not Found'} status
 */
export function refuseSocket(socket, status) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
}

/**
 * @param {ServerResponse} response
 * @param {unknown} body
 * @param {number} [status]
 */
export async function sendJson(response, body, status = 200) {
  await sendBody(response, status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, Buffer.from(JSON.stringify(body)));
}

/**
 * How often a reply that is not there yet says that it is coming. A page takes its request for lost after twenty seconds with no
 * sign of one (public/view/ask-viewer.js: answerMs).
 */
const comingMs = 5000;

/**
 * JSON that may be long in coming, such as what became of work in a terminal: it waits for its turn there, and for the agent to be
 * done. Until then the reply gets a space every few seconds, which JSON allows ahead of it. So a page tells it from a lost one,
 * and a proxy in front of the viewer does not give it up: Cloudflare does after two minutes with nothing of a reply.
 * @param {ServerResponse} response
 * @param {Promise<unknown>} coming - when it fails, the page is told so in JSON: the status has gone by then
 */
export async function sendOnceDone(response, coming) {
  // not to be compressed on the way: a proxy that does so holds the spaces back
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, no-transform' });
  const saying = setInterval(() => response.write(' '), comingMs);
  try {
    response.end(JSON.stringify(await coming));
  } catch (error) {
    response.end(JSON.stringify({ ok: false, error: 'viewer-failed' }));
    throw error;
  } finally {
    clearInterval(saying);
  }
}

/**
 * JSON that is there soon, for the most part: it is sent as any other then, compressed. On a busy computer it may be long in coming, and
 * says so meanwhile (sendOnceDone).
 * @param {ServerResponse} response
 * @param {Promise<unknown>} coming
 */
export async function sendSoon(response, coming) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {Promise<boolean>} */
  const late = new Promise((isLate) => {
    timer = setTimeout(() => isLate(true), comingMs);
  });
  const isLate = await Promise.race([coming.then(() => false), late]).finally(() => clearTimeout(timer));
  if (isLate) await sendOnceDone(response, coming);
  else await sendJson(response, await coming);
}

/**
 * Aborted once the reply is over — sent, or not waited for any more: the page went on to another file.
 * @param {ServerResponse} response
 * @returns {AbortSignal}
 */
export function goneSignal(response) {
  const gone = new AbortController();
  response.once('close', () => gone.abort());
  return gone.signal;
}

/**
 * JSON the browser keeps and asks about again: the same reply as last time comes back as 304 Not Modified.
 * @param {ServerResponse} response
 * @param {unknown} body
 */
export async function sendRevalidated(response, body) {
  const json = Buffer.from(JSON.stringify(body));
  const tag = tagOf(json);
  // the tag in a header of the viewer's own as well: Cloudflare does not pass ETag on to Safari, and the page sends the
  // tag back itself (view/revalidated-polls.js)
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ETag: tag, 'X-Viewer-Tag': tag };
  if (hasAlready(response, tag)) {
    response.writeHead(304, headers).end();
    return;
  }
  await sendBody(response, 200, headers, json);
}

/**
 * A picture, shown as what it is told to be and as nothing else.
 * @param {ServerResponse} response
 * @param {{ mediaType: string, bytes: Buffer }} picture
 * @param {{ cacheControl: string }} kept — how long the browser may keep it
 */
export function sendPicture(response, { mediaType, bytes }, { cacheControl }) {
  response.writeHead(200, { 'Content-Type': mediaType, 'Content-Length': bytes.length, 'Cache-Control': cacheControl, 'X-Content-Type-Options': 'nosniff' });
  response.end(bytes);
}

/** Bodies smaller than this gain nothing from gzip. */
const minGzipBytes = 1024;
const gzipAsync = promisify(gzip);

/**
 * A reply, gzipped when the browser accepts it and the body is worth compressing.
 * @param {ServerResponse} response
 * @param {number} status
 * @param {Record<string, string>} headers
 * @param {Buffer} body
 */
export async function sendBody(response, status, headers, body) {
  if (body.length < minGzipBytes || !acceptsGzip(response)) {
    response.writeHead(status, headers).end(body);
    return;
  }
  const zipped = await gzipAsync(body);
  response.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }).end(zipped);
}

/** @param {ServerResponse} response */
function acceptsGzip(response) {
  return /\bgzip\b/.test(response.req.headers['accept-encoding'] ?? '');
}

/**
 * The tag of a reply, by what it holds. It is weak: the same for the reply gzipped and not; a strong one Cloudflare drops
 * or weakens as it recompresses.
 * @param {Buffer} body
 */
export function tagOf(body) {
  return `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`;
}

/**
 * Whether the browser has the reply of this tag: its If-None-Match names it among those it lists. Compared weakly, as RFC
 * 9110 has it: a proxy that recompresses the reply — Cloudflare, gzip into brotli — hands the tag back weakened, W/"…".
 * @param {ServerResponse} response
 * @param {string} tag
 */
export function hasAlready(response, tag) {
  const opaque = (/** @type {string} */ one) => one.replace(/^W\//, '');
  return [...(response.req.headers['if-none-match'] ?? '').matchAll(/(?:W\/)?"[^"]*"/g)].some(([one]) => opaque(one) === opaque(tag));
}

/** How often a stream says that it is there. */
const pingMs = 15_000;

/**
 * Server-sent events: every one flushed at once, and gzipped when the browser takes it — a session's history is
 * megabytes of text that gzip shrinks several times, a terminal's screen is mostly colour codes.
 * @param {IncomingMessage} request
 * @param {ServerResponse} response
 * @returns {{ send: (event: string, data: unknown) => void, signal: AbortSignal, end: () => void }} — signal: aborted
 *   when the page closes the stream
 */
export function eventStream(request, response) {
  const zipped = acceptsGzip(response);
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    ...(zipped ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
  });
  response.flushHeaders();
  const out = zipped ? createGzip({ flush: zlibConstants.Z_SYNC_FLUSH }) : response;
  if (out !== response) out.pipe(response);
  const controller = new AbortController();
  // what comes after the stream has ended goes nowhere: a feed over a page's stream may have been reading — the
  // session's status, its file — when the page closed it, and tells what it read once it has it
  const write = (/** @type {string} */ text) => {
    if (!out.writableEnded) out.write(text);
  };
  // begun at once, by a comment: Firefox tells its page that a stream is open once the first byte of it is there
  write(':\n\n');
  // alive, with nothing else to say: an event the page hears — a comment it would not — to tell a stream gone from a
  // quiet one when it comes back into sight (public/view/feed-hub.js)
  const ping = setInterval(() => write('event: ping\ndata: null\n\n'), pingMs);
  request.on('close', () => {
    controller.abort();
    clearInterval(ping);
  });
  return {
    send: (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
    signal: controller.signal,
    end: () => {
      clearInterval(ping);
      out.end();
    },
  };
}

/**
 * @param {IncomingMessage} request
 * @param {number} limit
 * @returns {Promise<Buffer | undefined>} — undefined if the body exceeds limit; read to its end all the same, for the
 *   answer to reach a page still sending it, and what the page asks next to come over the same connection
 */
export async function readBody(request, limit) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    if (!(chunk instanceof Buffer)) continue;
    size += chunk.length;
    if (size > limit) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    if (!tooLarge) chunks.push(chunk);
  }
  return tooLarge ? undefined : Buffer.concat(chunks);
}

/**
 * @param {Buffer} bytes — of a request's body
 * @returns {unknown} — undefined if it is not JSON
 */
export function parseJson(bytes) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined; // malformed JSON — the request is refused as any other that lacks what it is to tell
  }
}

/**
 * The fields of what a page told, by their names: none of what is no object.
 * @param {unknown} body
 * @returns {Readonly<Record<string, unknown>>}
 */
export function fieldsOf(body) {
  return isRecord(body) ? body : {};
}
