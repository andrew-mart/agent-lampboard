// @ts-check
// The viewer's HTTP server: who may ask at all, and which group of addresses answers (api/). What is no address of theirs is
// a file of the page's (page-files.js).
// Transcripts contain everything the agent saw, secrets included, so the server listens only on a local address
// and answers only requests whose Host is that address: a page from another site cannot read it via DNS rebinding.
import http from 'node:http';
import { isSessionId } from '../public/model/ids.js';
import { changeAddresses } from './api/changes.js';
import { computerAddresses } from './api/computer.js';
import { feedAddresses } from './api/feeds.js';
import { fileAddresses } from './api/files.js';
import { harnessAddresses } from './api/harness.js';
import { herdrAddresses } from './api/herdr.js';
import { keptAddresses } from './api/kept.js';
import { meetingAddresses } from './api/meetings.js';
import { promptAddresses } from './api/prompts.js';
import { sessionNamesAddresses } from './api/session-names.js';
import { sessionAddresses } from './api/sessions.js';
import { vscodeAddresses } from './api/vscode.js';
import { computersByRequest } from './computers.js';
import { fieldsOf, parseJson, readBody, refuse, refuseSocket, refuseStranger } from './http.js';
import { createPageFiles } from './page-files.js';
import { isTrouble } from './state-file.js';

/**
 * @typedef {import('./http.js').IncomingMessage} IncomingMessage
 * @typedef {import('./http.js').ServerResponse} ServerResponse
 *
 * Where the page is opened from outside, behind a tunnel.
 * @typedef {object} PublicAddress
 * @property {string} origin https://viewer.example.com
 * @property {string} host viewer.example.com
 *
 * @typedef {object} ServerOptions
 * @property {string} host
 * @property {number} port 0 is any free one.
 * @property {readonly PublicAddress[]} publicAddresses Where else the page is opened at: answered as the local address is.
 * @property {import('../public/model/palettes.js').Palette} palette The page's colours.
 * @property {readonly import('./other-viewer.js').Computer[]} computers The other ones whose files open here.
 *
 * What the addresses work with: each group tells what it takes of it.
 * @typedef {import('./api/feeds.js').FeedsDeps
 *   & import('./api/prompts.js').PromptsDeps
 *   & import('./api/kept.js').KeptDeps
 *   & import('./api/herdr.js').HerdrDeps
 *   & import('./api/sessions.js').SessionsDeps
 *   & import('./api/session-names.js').SessionNamesDeps
 *   & import('./api/changes.js').ChangesDeps
 *   & import('./api/harness.js').HarnessDeps
 *   & import('./api/meetings.js').MeetingsDeps
 *   & import('./api/files.js').FilesDeps
 *   & import('./api/computer.js').ComputerDeps
 *   & import('./api/vscode.js').VsCodeDeps} AddressesDeps
 *
 * @typedef {ServerOptions
 *   & Omit<AddressesDeps, 'computersOf' | 'origins' | 'isFromViewer' | 'topics'>
 *   & { state: Pick<import('./viewer-state.js').ViewerState, 'changesMade'> }} ServerParts
 */

/** A body larger than this is not a change told by a page but something else. */
const maxBodyBytes = 256 * 1024;
/** /api/folder/<the document's folder>/<path from it> */
const besideDocument = /^\/api\/folder\/[^/]*\//;

/**
 * @param {ServerParts} parts
 * @returns {Promise<{ port: number, close: () => void }>}
 */
export async function startServer({ host, port, publicAddresses, palette, computers, ...parts }) {
  /** @type {Set<string>} */
  const hosts = new Set();
  /** The addresses the viewer's own pages are opened at. @type {Set<string>} */
  const origins = new Set();
  const page = await createPageFiles(palette);
  /** @type {Omit<AddressesDeps, 'topics'>} */
  const deps = { ...parts, computersOf: computersByRequest(computers), origins, isFromViewer: (request) => isFromViewer(request, 'request') };
  const answering = [
    promptAddresses(deps),
    keptAddresses(deps),
    herdrAddresses(deps),
    sessionAddresses(deps),
    sessionNamesAddresses(deps),
    changeAddresses(deps),
    harnessAddresses(deps),
    meetingAddresses(deps),
    fileAddresses(deps),
    computerAddresses(deps),
    vscodeAddresses(deps),
  ];
  /** A page is told over its stream of feeds what changed of the rest. @type {import('./http.js').Topics} */
  const topics = Object.assign({}, ...answering.map((group) => group.topics));
  const groups = [await feedAddresses({ ...deps, topics }), ...answering];
  const answers = {
    any: addressBook(groups.map((group) => group.any)),
    get: addressBook(groups.map((group) => group.get)),
    getOfSession: addressBook(groups.map((group) => group.ofSession?.get)),
    post: addressBook(groups.map((group) => group.post)),
    postOfSession: addressBook(groups.map((group) => group.ofSession?.post)),
    bytes: addressBook(groups.map((group) => group.bytes)),
    sockets: addressBook(groups.map((group) => group.sockets)),
  };
  /** @type {Readonly<Record<string, number>>} */
  const maxBytes = Object.assign({}, ...groups.map((group) => group.maxBytes));
  const { changesMade } = parts.state;

  const server = http.createServer((request, response) => {
    answer(request, response).catch((error) => {
      if (!isTrouble(error)) console.error(`${request.method} ${request.url} failed`, error);
      if (response.headersSent) response.end();
      // which file cannot be read or written, and why, as the log has it: the reader of the page may mend it
      else refuse(response, 500, isTrouble(error) ? error.message : '');
    });
  });
  server.on('upgrade', (request, socket, head) => {
    // Node has let go of the socket: an error on it that nobody hears, as when the browser resets it, would end the viewer
    socket.on('error', () => socket.destroy());
    joinSocket(request, socket, head).catch(() => socket.destroy());
  });
  await new Promise((done) => server.listen(port, host, () => done(undefined)));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error(`Unexpected server address ${String(address)}`);
  for (const name of ['127.0.0.1', 'localhost', '[::1]', host]) {
    hosts.add(`${name}:${address.port}`);
    origins.add(`http://${name}:${address.port}`);
  }
  for (const known of publicAddresses) {
    hosts.add(known.host);
    origins.add(known.origin);
  }
  return {
    port: address.port,
    close() {
      for (const group of groups) group.close?.();
      server.closeAllConnections();
      server.close();
    },
  };

  /** @param {IncomingMessage} request @param {ServerResponse} response */
  async function answer(request, response) {
    if (!hosts.has(request.headers.host ?? '')) return refuse(response, 403, 'Forbidden host');
    // An open page compares this with the build it was loaded from and offers to reload after an update.
    response.setHeader('X-Viewer-Build', page.build);
    const url = new URL(request.url ?? '/', 'http://localhost');
    // Any site's page may name an address here in a <script> or an <img>, though it can read no answer: the browser hands it
    // none but what lies beside a document, which the document in its sandbox asks for as a page of no origin (api/files.js).
    if (!besideDocument.test(url.pathname)) response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const known = answers.any(url.pathname);
    if (known !== undefined) return known.answer({ url, rest: known.rest, request, response });
    if (request.method === 'GET') return answerQuestion(url, request, response);
    if (request.method === 'POST') return takeTold(url, request, response);
    // the headers of a file of the page's: Node leaves out the body of an answer to HEAD
    if (request.method === 'HEAD' && !url.pathname.startsWith('/api/')) return page.serve(url.pathname, response);
    response.writeHead(405).end();
  }

  /** @param {URL} url @param {IncomingMessage} request @param {ServerResponse} response */
  async function answerQuestion(url, request, response) {
    const known = answers.get(url.pathname);
    if (known !== undefined) return known.answer({ url, rest: known.rest, request, response });
    const ofSession = answers.getOfSession(url.pathname);
    if (ofSession === undefined) return page.serve(url.pathname, response);
    const session = url.searchParams.get('session');
    if (!isSessionId(session)) return refuse(response, 400, 'Bad session id');
    return ofSession.answer({ url, rest: ofSession.rest, request, response, session });
  }

  /**
   * What a page tells — text to a session's terminal, a change of what the viewer keeps, a file — is taken only from the
   * viewer's own page: sessions run with permission to execute commands. So Origin is our address, the X-Viewer header is
   * there, and what is no file is JSON. A form or fetch from another site cannot send such a request without a CORS preflight,
   * and the server does not allow CORS.
   * @param {URL} url
   * @param {IncomingMessage} request
   * @param {ServerResponse} response
   */
  async function takeTold(url, request, response) {
    const isFromPage = origins.has(request.headers.origin ?? '') && request.headers['x-viewer'] === '1';
    const asItIs = answers.bytes(url.pathname);
    const isAsExpected = asItIs !== undefined || (request.headers['content-type'] ?? '').startsWith('application/json');
    if (!isFromPage || !isAsExpected) return refuseStranger({ request, response });
    if (asItIs !== undefined) return asItIs.answer({ url, rest: asItIs.rest, request, response });

    const limit = maxBytes[url.pathname] ?? maxBodyBytes;
    const bytes = await readBody(request, limit);
    if (bytes === undefined) return refuse(response, 413, `Too long: the viewer takes ${limit / 1024} KB at once`);
    const body = parseJson(bytes);
    const known = answers.post(url.pathname);
    if (known !== undefined) return known.answer({ url, rest: known.rest, request, response, body });
    const { session } = fieldsOf(body);
    if (!isSessionId(session)) return refuse(response, 400, 'Bad session id');
    const ofSession = answers.postOfSession(url.pathname);
    if (ofSession === undefined) return refuse(response, 404, 'Not found');
    return takeOnce({ url, rest: ofSession.rest, request, response, body, session }, ofSession.answer);
  }

  /**
   * A change of what the viewer keeps comes under an id of the page's. Told again, its answer lost on the way, or come late,
   * after it was told again, it is not made again: it would undo what was changed since. What is kept by now is its answer,
   * as to the question at the same address.
   * @param {import('./http.js').Told & import('./http.js').OfSession} told
   * @param {(told: import('./http.js').Told & import('./http.js').OfSession) => Promise<void> | void} take
   */
  async function takeOnce(told, take) {
    const { url, session, request, response } = told;
    const id = request.headers['x-viewer-change'];
    if (typeof id !== 'string') return take(told);
    let isMadeNow = false;
    const { ok } = await changesMade.once(session, id, async () => {
      isMadeNow = true;
      await take(told);
      return { ok: response.statusCode === 200 };
    });
    if (isMadeNow) return;
    if (!ok) return take(told);
    url.searchParams.set('session', session);
    return answerQuestion(url, request, response);
  }

  /** @param {IncomingMessage} request @param {import('node:stream').Duplex} socket @param {Buffer} head */
  async function joinSocket(request, socket, head) {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const isAllowed = hosts.has(request.headers.host ?? '') && isFromViewer(request, 'socket');
    const known = isAllowed ? answers.sockets(url.pathname) : undefined;
    if (known === undefined) return refuseSocket(socket, '403 Forbidden');
    return known.answer({ url, rest: known.rest, request, socket, head });
  }

  /**
   * Whether a request comes from a page of the viewer — VS Code's own behind it included — not from another site in the
   * browser. A browser tells the site a request comes from (Sec-Fetch-Site: a link followed, an address typed — "none") and
   * the origin of what it sends; a program that is no browser tells neither, and is no other site's page.
   * @param {IncomingMessage} request
   * @param {'request' | 'socket'} kind — a WebSocket is sent by a page always, with its origin
   */
  function isFromViewer(request, kind) {
    const site = request.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
    const { origin } = request.headers;
    return origin === undefined ? kind === 'request' : origins.has(origin);
  }
}

/**
 * All the answers of one kind, out of every group's (http.js: Addresses).
 * @template Answer
 * @param {readonly (Readonly<Record<string, Answer>> | undefined)[]} tables
 * @returns {(pathname: string) => { answer: Answer, rest: string } | undefined} — none at an address that is no group's
 */
function addressBook(tables) {
  /** @type {Map<string, Answer>} */
  const whole = new Map();
  /** By what they start with. @type {Map<string, Answer>} */
  const starred = new Map();
  for (const [address, answer] of tables.flatMap((table) => Object.entries(table ?? {}))) {
    const [known, key] = address.endsWith('*') ? [starred, address.slice(0, -1)] : [whole, address];
    if (known.has(key)) throw new Error(`Two of the groups answer at ${address}`);
    known.set(key, answer);
  }
  return (pathname) => {
    const answer = whole.get(pathname);
    if (answer !== undefined) return { answer, rest: '' };
    for (const [start, under] of starred) if (pathname.startsWith(start)) return { answer: under, rest: pathname.slice(start.length) };
    return undefined;
  };
}
