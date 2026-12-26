import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { tempDir } from '../test-support/temp-dir.js';
import { createOtherViewer } from '../server/other-viewer.js';

/**
 * @param {import('node:test').TestContext} t
 * @param {net.Server} server
 * @param {string | number} [at] - a socket's path, or a port: by default any free one
 * @returns {Promise<number>} the port, if it is at one
 */
async function listening(t, server, at = 0) {
  await new Promise((done) => (typeof at === 'string' ? server.listen(at, () => done(undefined)) : server.listen(at, '127.0.0.1', () => done(undefined))));
  t.after(() => server.close());
  const address = server.address();
  return address === null || typeof address === 'string' ? 0 : address.port;
}

/**
 * What a page gets for a file on another computer, its viewer waited for no longer than 200 ms to be connected to.
 * @param {import('node:test').TestContext} t
 * @param {Pick<import('../server/other-viewer.js').Computer, 'viewer' | 'tunnel'>} way
 */
async function readThrough(t, way) {
  const there = createOtherViewer({ name: 'PC', folders: ['D:/'], headers: {}, ...way }, { connectMs: 200, answerMs: 200, log: () => undefined });
  const here = http.createServer(async (request, response) => {
    if ((await there.pass(request, response)) === 'away') response.writeHead(502).end('away');
  });
  const port = await listening(t, here);
  const reply = await fetch(`http://127.0.0.1:${port}/api/file?path=D%3A%2Fnotes.txt`);
  return [reply.status, await reply.text()];
}

/** The address a viewer is opened at on its own computer, where this one does not reach it. */
const atHome = { origin: 'http://127.0.0.1:7788', host: '127.0.0.1:7788' };

/**
 * A viewer there, as every one is: it answers only what is asked at the address it is opened at, and with the build of
 * its page.
 * @param {http.RequestListener} [answer] - by default, the address asked
 */
const viewerAtHome = (answer = (request, response) => response.end(request.url)) =>
  http.createServer((request, response) => {
    if (request.headers.host !== atHome.host) return void response.writeHead(403).end('Forbidden host');
    response.setHeader('X-Viewer-Build', '0f1e2d3c4b5a');
    answer(request, response);
  });

test('A viewer is reached through a tunnel, by the address it is opened at on its computer', async (t) => {
  // macOS and Linux take a short path only for a socket; Windows has its own kind
  const socketPath = process.platform === 'win32' ? `\\\\.\\pipe\\other-viewer-${process.pid}` : join(tempDir('ov-'), 's');
  await listening(t, viewerAtHome(), socketPath);
  const port = await listening(t, viewerAtHome());

  const asked = [200, '/api/file?path=D%3A%2Fnotes.txt'];
  assert.deepEqual([await readThrough(t, { viewer: atHome, tunnel: { port } }), await readThrough(t, { viewer: atHome, tunnel: { socketPath } })], [asked, asked]);
});

// A computer gone to sleep refuses nothing: with the connection waited for as long as the system does, the page would
// wait for minutes. Here the far end takes the connection and says nothing, where a secure one is to be made
test('A computer that lets no connection be made is given up soon', { timeout: 5000 }, async (t) => {
  const silent = net.createServer((socket) => void t.after(() => socket.destroy()));
  const port = await listening(t, silent);

  assert.deepEqual(await readThrough(t, { viewer: { origin: 'https://viewer.example.com', host: 'viewer.example.com' }, tunnel: { port } }), [502, 'away']);
});

// A blame of a long history, a search of a large project
test('Once connected, the viewer there may take its time to answer', async (t) => {
  const port = await listening(t, viewerAtHome(async (_, response) => {
    await delay(500);
    response.end('found');
  }));

  assert.deepEqual(await readThrough(t, { viewer: atHome, tunnel: { port } }), [200, 'found']);
});

// The page waits for what is on this computer meanwhile
test("A question of the viewer's own is not waited for long: no answer, or one that is not JSON, is none", { timeout: 5000 }, async (t) => {
  const silent = await listening(t, viewerAtHome(() => undefined));
  const refusing = await listening(t, viewerAtHome((_, response) => response.writeHead(404).end('Not found')));
  const answering = await listening(t, viewerAtHome((_, response) => response.end('{"existing":[]}')));
  const asked = (/** @type {number} */ port) => createOtherViewer({ name: 'PC', folders: ['D:/'], headers: {}, viewer: atHome, tunnel: { port } }, { connectMs: 200, answerMs: 200, log: () => undefined }).ask('/api/paths/existing', { paths: ['D:/a.md'] });

  assert.deepEqual(await Promise.all([silent, refusing, answering].map(asked)), [undefined, undefined, { existing: [] }]);
});

// The tunnel's port taken by another program, a login's page in front of the viewer, a wrong address in the settings: the
// page would take what comes for the file
test('What is not answered by a viewer is no answer', async (t) => {
  const port = await listening(t, http.createServer((_, response) => response.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Sign in</h1>')));

  assert.deepEqual(await readThrough(t, { viewer: atHome, tunnel: { port } }), [502, 'away']);
});

// Read by whoever wrote the settings: every file of a folder asked about would say the same again
test('Why a computer does not answer is written down once, and that it answers again', async (t) => {
  let isViewer = false;
  const viewer = viewerAtHome((_, response) => response.end('{}'));
  const port = await listening(t, http.createServer((request, response) => (isViewer ? viewer.emit('request', request, response) : response.writeHead(403).end())));
  /** @type {string[]} */
  const lines = [];
  const there = createOtherViewer({ name: 'PC', folders: ['D:/'], headers: {}, viewer: atHome, tunnel: { port } }, { connectMs: 200, answerMs: 200, log: (line) => lines.push(line) });

  await there.ask('/api/machine');
  await there.ask('/api/machine');
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? '', /PC does not answer.*403/);

  isViewer = true;
  await there.ask('/api/machine');
  await there.ask('/api/machine');
  assert.deepEqual(lines.slice(1), ['PC answers again']);
});
