// @ts-check
// Questions to Codex's app server, over a connection of their own that lasts as long as they do (codex-connection.js).
import { isRecord } from '../public/model/narrow.js';

/**
 * Asks one thing of the server, by its protocol.
 * @typedef {(method: string, params: Readonly<Record<string, unknown>>) => Promise<CodexReply>} AskCodex
 * @typedef {{ ok: true, result: unknown } | { ok: false, error: string }} CodexReply — error: "unreachable", or the server's own words
 */

/** An answer is waited for so long: the server tells at once what its files say. */
const answerMs = 8000;

/**
 * @template Answer
 * @param {() => Pick<import('ws').WebSocket, 'on' | 'once' | 'send' | 'close' | 'terminate'>} connect
 * @param {(ask: AskCodex) => Promise<Answer>} talk
 * @returns {Promise<Answer>} What the talk came to: each of its questions is answered as unreachable where the server is.
 */
export async function askingCodex(connect, talk) {
  const client = connect();
  let nextId = 1;
  /** @type {Map<number, (reply: CodexReply) => void>} */
  const waiting = new Map();
  let isGone = false;
  const lose = () => {
    isGone = true;
    for (const answer of waiting.values()) answer({ ok: false, error: 'unreachable' });
    waiting.clear();
  };
  const opened = new Promise((done) => {
    client.once('open', () => done(undefined));
    client.once('close', () => done(undefined));
  });
  client.on('error', lose);
  client.on('close', lose);
  client.on('message', (data) => {
    const message = parsed(String(data));
    const answer = isRecord(message) && typeof message.id === 'number' ? waiting.get(message.id) : undefined;
    if (!isRecord(message) || answer === undefined) return;
    waiting.delete(Number(message.id));
    answer(message.error === undefined ? { ok: true, result: message.result } : { ok: false, error: isRecord(message.error) ? String(message.error.message) : 'unexplained' });
  });
  /** @type {AskCodex} */
  const ask = (method, params) =>
    new Promise((done) => {
      if (isGone) return done({ ok: false, error: 'unreachable' });
      const id = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        done({ ok: false, error: 'unreachable' });
      }, answerMs);
      waiting.set(id, (reply) => {
        clearTimeout(timer);
        done(reply);
      });
      client.send(JSON.stringify({ id, method, params }));
    });
  const givingUp = setTimeout(() => client.terminate(), answerMs);
  await opened;
  clearTimeout(givingUp);
  try {
    if (!isGone) {
      await ask('initialize', { clientInfo: { name: 'agent-lampboard', title: 'Agent Lampboard', version: '0.1.0' }, capabilities: { experimentalApi: true } });
      if (!isGone) client.send(JSON.stringify({ method: 'initialized' }));
    }
    return await talk(ask);
  } finally {
    client.close();
  }
}

/** @param {string} json @returns {unknown} */
function parsed(json) {
  try {
    return JSON.parse(json);
  } catch {
    return undefined; // not a message of the protocol
  }
}
