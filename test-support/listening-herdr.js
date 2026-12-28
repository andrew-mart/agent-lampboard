// @ts-check
import { createServer } from 'node:net';
import { join } from 'node:path';
import { socketAddress } from '../server/herdr-socket.js';
import { tempDir } from './temp-dir.js';

/**
 * A server that answers as herdr does: one JSON line in, one JSON line out, and the connection closed. Remembers the
 * requests and the most connections waiting for their answer at once — from the connection to the answer sent: the old
 * one's close may come after the next connection, when the asker went on as soon as its own side closed.
 * @param {import('node:test').TestContext} t
 * @param {(request: { id: string, method: string, params: Record<string, unknown> }) => Record<string, unknown>} answer —
 *   the reply line, without the id
 */
export async function listeningHerdr(t, answer) {
  const socketPath = join(tempDir('ccw-herdr-'), 'herdr.sock');
  /** @type {{ method: string, params: Record<string, unknown> }[]} */
  const requests = [];
  let open = 0;
  let mostOpen = 0;
  const server = createServer((socket) => {
    open++;
    mostOpen = Math.max(mostOpen, open);
    let text = '';
    socket.on('data', (chunk) => {
      text += chunk.toString('utf8');
      if (!text.includes('\n')) return;
      const request = JSON.parse(text);
      requests.push({ method: request.method, params: request.params });
      // herdr takes a moment to answer
      setTimeout(() => {
        open--;
        socket.end(`${JSON.stringify({ id: request.id, ...answer(request) })}\n`);
      }, 5);
    });
  });
  await new Promise((resolve) => server.listen(socketAddress(socketPath), () => resolve(undefined)));
  t.after(() => server.close());
  return { socketPath, requests, mostOpen: () => mostOpen };
}
