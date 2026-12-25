// @ts-check
// A conversation with a language server over its input and output: JSON-RPC messages, each after its length in bytes.
import { isRecord } from '../public/model/narrow.js';

/**
 * @typedef {{ request: (method: string, params: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>, notify: (method: string, params: unknown) => void, end: (why: Error) => void }} LspConnection
 *   — request: failed once its signal is aborted, by the signal's reason; end: what waits for a reply fails
 * @typedef {{ resolve: (result: unknown) => void, reject: (why: unknown) => void, method: string }} Waiting
 */

/** What ends a message's head. */
const headEnd = Buffer.from('\r\n\r\n');

/**
 * @param {{ input: NodeJS.WritableStream, output: NodeJS.ReadableStream, answer: (method: string, params: unknown) => unknown, told: (method: string, params: unknown) => void }} server
 *   — input, output: the server's; answer: to what it asks; told: what it tells
 * @returns {LspConnection}
 */
export function createLspConnection({ input, output, answer, told }) {
  /** @type {Map<number, Waiting>} */
  const waiting = new Map();
  let asked = 0;
  /** @param {Readonly<Record<string, unknown>>} message */
  const send = (message) => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    input.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  // the server gone, its pipe is closed: its end is told by its process
  input.on('error', () => undefined);

  /** @param {unknown} message */
  const take = (message) => {
    if (!isRecord(message)) return;
    if (typeof message.method === 'string') {
      if (message.id === undefined) told(message.method, message.params);
      else send({ id: message.id, result: answer(message.method, message.params) ?? null });
      return;
    }
    const reply = typeof message.id === 'number' ? waiting.get(message.id) : undefined;
    if (reply === undefined || typeof message.id !== 'number') return;
    waiting.delete(message.id);
    if (isRecord(message.error)) reply.reject(new Error(`${reply.method}: ${String(message.error.message)}`));
    else reply.resolve(message.result);
  };
  output.on('data', messagesOf(take));

  return {
    request: (method, params, { signal } = {}) =>
      new Promise((resolve, reject) => {
        const id = ++asked;
        const forget = () => {
          if (!waiting.delete(id)) return;
          send({ method: '$/cancelRequest', params: { id } });
          reject(signal?.reason);
        };
        signal?.addEventListener('abort', forget, { once: true });
        waiting.set(id, { resolve, reject, method });
        send({ id, method, params });
      }),
    notify: (method, params) => send({ method, params }),
    end: (why) => {
      const left = [...waiting.values()];
      waiting.clear();
      for (const { reject } of left) reject(why);
    },
  };
}

/**
 * The messages in a stream of bytes, however it is cut.
 * @param {(message: unknown) => void} take — each message, read
 * @returns {(chunk: Buffer) => void}
 */
function messagesOf(take) {
  /** @type {Buffer[]} */
  let chunks = [];
  let held = 0;
  /** The bytes the next message ends at: known once its head has come. */
  let needed = 0;
  return (chunk) => {
    chunks.push(chunk);
    held += chunk.length;
    // a long reply comes in many pieces: they are put together once, when all of it is there
    if (held < needed) return;
    let bytes = Buffer.concat(chunks);
    for (;;) {
      const head = bytes.indexOf(headEnd);
      const start = head + headEnd.length;
      needed = head < 0 ? 0 : start + Number(/Content-Length: *(\d+)/i.exec(bytes.toString('latin1', 0, head))?.[1] ?? 0);
      if (head < 0 || bytes.length < needed) break;
      const message = bytes.toString('utf8', start, needed);
      bytes = bytes.subarray(needed);
      take(JSON.parse(message));
    }
    chunks = [bytes];
    held = bytes.length;
  };
}
