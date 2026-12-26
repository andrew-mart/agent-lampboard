// @ts-check
// The viewer on another computer, asked by this one about what is on the disk there. A page's request is passed on to it
// as it came and its answer passed back, so what the page can do with a file here it can do with one there. The viewer
// there answers this one as it does its own page, which it is reached as: at the address that page is opened at, whether
// that is reached from here as it is or through a tunnel.
import http from 'node:http';
import https from 'node:https';
import { text } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { urlToHttpOptions } from 'node:url';

/**
 * @typedef {{ port: number } | { socketPath: string }} TunnelEnd — where a tunnel to another computer starts here
 * @typedef {import('../public/model/computers.js').OtherComputer & { viewer: import('./app.js').PublicAddress, tunnel: TunnelEnd | undefined, headers: Readonly<Record<string, string>> }} Computer
 *   — viewer: the address its page is opened at on that computer, or from outside; tunnel: none when that address is
 *   reached from here as it is; headers: sent with every request, for a login in front of the viewer
 * @typedef {{ connectMs: number, answerMs: number, log: (line: string) => void }} Asking — connectMs: how long a connection
 *   to the other computer may take; answerMs: how long a question of this viewer's own is waited for; log: where it is
 *   written down that a computer does not answer
 * @typedef {import('../public/model/computers.js').OtherComputer & { pass: (request: http.IncomingMessage, response: http.ServerResponse, body?: unknown) => Promise<'answered' | 'away'>, ask: (address: string, question?: unknown) => Promise<unknown> }} OtherViewer
 *   — pass: a page's request answered by the viewer there; body: its JSON, once it is read; away: it did not answer, and
 *   nothing is sent to the page; ask: what the viewer there says at an address, or of a question sent there as JSON — none
 *   when it does not answer in time, or not in JSON
 */

/** Marks what one viewer passes on to another: it is answered there and not passed on again — it might come back. */
export const passedOnMark = 'x-viewer-passed';
/** What of a page's request goes on to the other viewer: no cookie of this one's, nor what a proxy in front of it adds. */
const passedOn = ['accept', 'accept-encoding', 'range', 'if-range'];
const passedWithBody = [...passedOn, 'content-type', 'content-length'];
/** What of its answer comes back: this viewer's own headers — the build of its page — stay its own. */
const passedBack = ['content-type', 'content-length', 'content-encoding', 'content-disposition', 'content-range', 'accept-ranges', 'etag', 'last-modified', 'cache-control', 'vary', 'content-security-policy'];
/** With every answer: a page from there runs in its sandbox alone — this viewer's address is not its own. */
const kept = { 'content-security-policy': 'sandbox', 'x-content-type-options': 'nosniff' };

/**
 * @param {Computer} computer
 * @param {Asking} asking
 * @returns {OtherViewer}
 */
export function createOtherViewer({ name, folders, viewer, tunnel, headers: login }, { connectMs, answerMs, log }) {
  const { protocol, hostname, port } = urlToHttpOptions(new URL(viewer.origin));
  const { request: open } = protocol === 'https:' ? https : http;
  const connected = protocol === 'https:' ? 'secureConnect' : 'connect';
  /** @type {http.RequestOptions} */
  const way = tunnel === undefined ? { hostname, port } : 'port' in tunnel ? { hostname: '127.0.0.1', port: tunnel.port } : tunnel;

  /**
   * @param {string} method
   * @param {string} path — with its query
   * @param {http.OutgoingHttpHeaders} headers
   * @param {AbortSignal} [signal]
   */
  const send = (method, path, headers, signal) => {
    // what is written there is taken from its own page alone
    const asItsPage = method === 'POST' ? { origin: viewer.origin, 'x-viewer': '1' } : {};
    // a connection of its own, and not to be closed with the answer: an upload refused at once would be cut as it goes,
    // and the refusal lost with it
    const asked = open({ ...way, method, path, headers: { ...login, ...headers, ...asItsPage, host: viewer.host, connection: 'keep-alive', [passedOnMark]: '1' }, agent: false, timeout: connectMs, signal });
    asked.on('timeout', () => asked.destroy(new Error(`no connection in ${connectMs / 1000} s`)));
    // connected, it may take its time: a blame, a search of a large project
    asked.on('socket', (socket) => socket.once(connected, () => socket.setTimeout(0)));
    return asked;
  };

  /**
   * The viewer's answer. Anything else that answers in its place — a login's page, another program — is none: every
   * viewer names the build of its page.
   * @param {http.ClientRequest} asked
   * @returns {Promise<http.IncomingMessage>}
   */
  const answerTo = async (asked) => {
    /** @type {http.IncomingMessage} */
    const answer = await new Promise((resolve, reject) => asked.on('response', resolve).on('error', reject));
    if (answer.headers['x-viewer-build'] !== undefined) return answer;
    asked.destroy();
    throw new Error(`what answers is no viewer opened at ${viewer.origin}: ${answer.statusCode} ${answer.statusMessage}`);
  };

  /** Whether it answered last: that it does not is written down once, not at every file asked about. */
  let isHeard = true;
  const heard = () => {
    if (!isHeard) log(`${name} answers again`);
    isHeard = true;
  };
  /** @param {unknown} error */
  const unheard = (error) => {
    if (isHeard) log(`${name} does not answer: ${reasonOf(error)}`);
    isHeard = false;
  };

  return {
    name,
    folders,
    async pass(request, response, body) {
      const headers = body === undefined ? picked(request.headers, passedWithBody) : { ...picked(request.headers, passedOn), 'content-type': 'application/json' };
      const asked = send(request.method ?? 'GET', request.url ?? '/', headers);
      // the page went on to something else: the viewer there need not finish
      response.once('close', () => asked.destroy());
      if (body === undefined) request.pipe(asked);
      else asked.end(JSON.stringify(body));
      try {
        const answer = await answerTo(asked);
        heard();
        response.writeHead(answer.statusCode ?? 502, { ...kept, ...picked(answer.headers, passedBack) });
        await pipeline(answer, response);
        return 'answered';
      } catch (error) {
        // the page left, or the answer was cut midway, and the page's with it
        if (response.destroyed) return 'answered';
        unheard(error);
        return 'away';
      } finally {
        // what the page sends still, of an upload answered before its end, is let through: its next request waits behind it
        request.unpipe(asked);
        request.resume();
      }
    },
    async ask(address, question) {
      const [method, headers] = question === undefined ? ['GET', {}] : ['POST', { 'content-type': 'application/json' }];
      const asked = send(method, address, headers, AbortSignal.timeout(answerMs));
      asked.end(JSON.stringify(question));
      try {
        const said = await text(await answerTo(asked));
        heard();
        return parsed(said);
      } catch (error) {
        unheard(error);
        return undefined;
      }
    },
  };
}

/**
 * @param {http.IncomingHttpHeaders} headers
 * @param {readonly string[]} names
 * @returns {http.OutgoingHttpHeaders}
 */
function picked(headers, names) {
  return Object.fromEntries(names.flatMap((name) => (headers[name] === undefined ? [] : [[name, headers[name]]])));
}

/**
 * @param {string} said
 * @returns {unknown} — none for what is not JSON: a viewer from before the question was known
 */
function parsed(said) {
  try {
    return JSON.parse(said);
  } catch {
    return undefined;
  }
}

/** @param {unknown} error */
function reasonOf(error) {
  if (!(error instanceof Error)) return String(error);
  // of several addresses tried, as localhost has, each has a message of its own, and all of them together none
  return error.message || ('code' in error ? String(error.code) : error.name);
}
