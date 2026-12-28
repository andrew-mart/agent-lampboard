// @ts-check
// VS Code behind the viewer's own address, at /vscode/: a request there goes on to VS Code's web server (vscode.js) with the
// token that server asks for, which the browser never gets, and as if it came from that server's own page. And the address that
// leads a browser there, to a file at its line.
import http from 'node:http';
import net from 'node:net';
import { vscodeFileAddress } from '../../public/model/vscode.js';
import { kindAt } from '../files.js';
import { refuse, refuseSocket } from '../http.js';
import { vscodeBasePath, vscodeFolderOf } from '../vscode.js';

/**
 * @typedef {object} VsCodeDeps
 * @property {{ vscode: import('../vscode.js').VsCode | undefined }} computer Without a VS Code the viewer runs none.
 * @property {(request: import('../http.js').IncomingMessage) => boolean} isFromViewer It turns away what a page of another site
 *   sent, for which VS Code would read and write any file. What is sent by no browser passes, for that names no page.
 */

/**
 * @param {VsCodeDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function vscodeAddresses({ computer: { vscode }, isFromViewer }) {
  return {
    get: { '/api/vscode/open': openInBrowser },
    any: { [vscodeBasePath]: passOn, [`${vscodeBasePath}/*`]: passOn },
    sockets: { [vscodeBasePath]: joinSocket, [`${vscodeBasePath}/*`]: joinSocket },
  };

  /**
   * A file opened in VS Code at its project's folder, at its line: the browser is sent on to VS Code's address for it.
   * @param {import('../http.js').Asked} asked — ?path=<the file>&line=<n>
   */
  async function openInBrowser({ url, request, response }) {
    if (vscode === undefined) return refuse(response, 404, noVsCode);
    const authority = pageAuthority(request.headers);
    if (authority === undefined) return refuse(response, 400, 'No host');
    const path = url.searchParams.get('path') ?? '';
    if ((await kindAt(path)) !== 'file') return refuse(response, 404, 'No such file');
    const lineText = url.searchParams.get('line') ?? '';
    const line = /^[1-9]\d*$/.test(lineText) ? Number(lineText) : undefined;
    response.writeHead(302, { Location: vscodeFileAddress({ folder: await vscodeFolderOf(path), path, line, authority }) }).end();
  }

  /**
   * A request passed on to VS Code's server, and its answer back.
   * @param {import('../http.js').Asked} asked
   */
  async function passOn({ request, response }) {
    if (vscode === undefined) return refuse(response, 404, noVsCode);
    if (!isFromViewer(request)) return refuse(response, 403, 'Forbidden: VS Code is reached from the viewer only');
    const target = await vscode.target();
    if (target === undefined) return refuse(response, 503, 'VS Code did not start');
    // whoever asked may have left while VS Code started, which takes seconds
    if (response.destroyed) return;
    const upstream = http.request({ host: '127.0.0.1', port: target.port, method: request.method, path: request.url, headers: headersFor(request.headers, target) }, (reply) => {
      response.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(response);
    });
    upstream.on('error', () => {
      if (!response.headersSent) refuse(response, 502, 'VS Code did not answer');
      else response.end();
    });
    // whoever asked left midway: VS Code need not wait for the rest of what they send, nor finish its answer
    response.once('close', () => upstream.destroy());
    request.pipe(upstream);
  }

  /**
   * A WebSocket to VS Code's server — its page's connection to it — passed through as it is.
   * @param {import('../http.js').AskedSocket} asked
   */
  async function joinSocket({ request, socket, head }) {
    const target = await vscode?.target();
    if (target === undefined) return refuseSocket(socket, '403 Forbidden');
    // the page may have left meanwhile: its end is told once, and was
    if (socket.readableEnded) socket.destroy();
    if (socket.destroyed) return;
    const upstream = net.connect(target.port, '127.0.0.1', () => {
      upstream.write(`${request.method} ${request.url} HTTP/1.1\r\n${headerLines(headersFor(request.headers, target)).join('\r\n')}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    // either side ended or gone — a tab closed, the server stopped — takes the other along: an upgraded socket stays
    // half-open after its end, and a pipe passes the end on without closing anything
    takesAlong(upstream, socket);
    takesAlong(socket, upstream);
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  }
}

const noVsCode = 'The viewer runs no VS Code: start it with --vscode';

/** @param {import('node:stream').Duplex} one @param {import('node:stream').Duplex} other */
function takesAlong(one, other) {
  one.on('end', () => other.destroy());
  one.on('close', () => other.destroy());
}

/**
 * A request's headers as VS Code's server is to get them: to its own address, from its own page, with its token.
 * @param {http.IncomingHttpHeaders} headers
 * @param {import('../vscode.js').VsCodeTarget} target
 * @returns {http.OutgoingHttpHeaders}
 */
function headersFor(headers, target) {
  const own = `127.0.0.1:${target.port}`;
  const cookies = (headers.cookie ?? '')
    .split(';')
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie !== '' && !cookie.startsWith('vscode-tkn='));
  // VS Code's page connects where the browser reached the viewer, not to VS Code's own address, which a browser
  // elsewhere cannot reach
  const authority = pageAuthority(headers);
  return {
    ...headers,
    host: own,
    ...(authority === undefined ? {} : { 'x-forwarded-host': authority }),
    ...(headers.origin === undefined ? {} : { origin: `http://${own}` }),
    cookie: [...cookies, `vscode-tkn=${target.token}`].join('; '),
  };
}

/** Headers as they go over a connection, one of several values a line for each. @param {http.OutgoingHttpHeaders} headers */
function headerLines(headers) {
  /** @type {string[]} */
  const lines = [];
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    for (const one of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${one}`);
  }
  return lines;
}

/**
 * Where the browser reached the viewer — or the public address a gate in front of it names: the address VS Code's page
 * is reached at, which names the files of its server too.
 * @param {http.IncomingHttpHeaders} headers
 * @returns {string | undefined}
 */
function pageAuthority(headers) {
  const forwarded = headers['x-forwarded-host'];
  return typeof forwarded === 'string' ? forwarded : headers.host;
}
