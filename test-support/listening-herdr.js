// @ts-check
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { socketAddress } from '../server/herdr-socket.js';
import { tempDir } from './temp-dir.js';

/**
 * A server that answers as herdr does: one JSON line in, one JSON line out, and the connection closed. Remembers the
 * requests and the most connections waiting for their answer at once — from the connection to the answer sent: the old
 * one's close may come after the next connection, when the asker went on as soon as its own side closed.
 * @param {import('node:test').TestContext} t
 * @param {(request: { id: string, method: string, params: Record<string, unknown> }) => Record<string, unknown> | undefined} answer —
 *   the reply line, without the id; none: it never answers
 * @param {(line: Buffer) => readonly Buffer[]} [parts] - those the reply line comes in: it comes in one, unless told
 */
export async function listeningHerdr(t, answer, parts = (line) => [line]) {
  const socketPath = join(tempDir('ccw-herdr-'), 'herdr.sock');
  /** @type {{ method: string, params: Record<string, unknown> }[]} */
  const requests = [];
  let open = 0;
  let mostOpen = 0;
  /** @param {import('node:net').Socket} socket @param {Buffer} line */
  const reply = async (socket, line) => {
    for (const part of parts(line)) {
      // herdr takes a moment to answer
      await delay(5);
      socket.write(part);
    }
    open--;
    socket.end();
  };
  const server = createServer((socket) => {
    open++;
    mostOpen = Math.max(mostOpen, open);
    let text = '';
    socket.on('data', (chunk) => {
      text += chunk.toString('utf8');
      if (!text.includes('\n')) return;
      const request = JSON.parse(text);
      requests.push({ method: request.method, params: request.params });
      const answered = answer(request);
      if (answered !== undefined) void reply(socket, Buffer.from(`${JSON.stringify({ id: request.id, ...answered })}\n`));
    });
  });
  await new Promise((resolve) => server.listen(socketAddress(socketPath), () => resolve(undefined)));
  t.after(() => server.close());
  return { socketPath, requests, mostOpen: () => mostOpen };
}
