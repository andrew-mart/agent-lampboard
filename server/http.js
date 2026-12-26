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
 * A refusal in plain words.
 * @param {ServerResponse} response
 * @param {number} status
 * @param {string} words
 */
export function refuse(response, status, words) {
  response.writeHead(status).end(words);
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
