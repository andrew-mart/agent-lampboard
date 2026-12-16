// @ts-check
// Voice signaling only. The browser exchanges audio with Realtime over WebRTC.
// One viewer connection owns one call on an already loaded Codex thread.
import { WebSocket, WebSocketServer } from 'ws';
import { randomUUID } from 'node:crypto';
import { isRecord } from '../public/model/narrow.js';

/** @param {import('ws').RawData} raw @returns {unknown} */
function decode(raw) {
  try {
    return JSON.parse(raw.toString());
  } catch {
    return undefined;
  }
}

/** @param {WebSocket} browser */
function voiceCaptions(browser) {
  const partial = { user: '', assistant: '' };
  let latest = '';
  /** @param {unknown} method @param {Record<string, unknown>} params */
  return (method, { role, delta, text }) => {
    if (role !== 'user' && role !== 'assistant') return;
    const previous = partial[role];
    let caption;
    if (method === 'thread/realtime/transcript/delta' && typeof delta === 'string') {
      caption = (previous + delta).slice(-1200);
      partial[role] = caption;
    } else if (method === 'thread/realtime/transcript/done' && typeof text === 'string') {
      partial[role] = '';
      // Codex can finish the user's transcript after the reply has already started.
      if (previous && latest !== role) return;
      caption = text.slice(-1200);
    } else return;
    if (!caption.trim() || caption === previous) return;
    latest = role;
    browser.send(JSON.stringify({ speaker: role, caption }));
  };
}

/**
 * @param {WebSocket} browser
 * @param {string} threadId
 * @param {() => WebSocket} connect
 * @param {() => void} release
 */
function call(browser, threadId, connect, release) {
  /** @type {WebSocket | undefined} */
  let daemon;
  const caption = voiceCaptions(browser);
  let offer = '';
  let answered = false;
  let ended = false;
  let closing = false;
  /** @type {'waiting' | 'loading' | 'starting' | 'active' | 'stopping'} */
  let state = 'waiting';
  let alive = true;
  browser.on('pong', () => { alive = true; });
  const heartbeat = setInterval(() => {
    if (!alive) return browser.terminate();
    alive = false;
    if (browser.readyState === WebSocket.OPEN) browser.ping();
  }, 10_000);
  const timeout = setTimeout(() => finish('Voice connection timed out.'), 30_000);
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let stopTimer;

  const dispose = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timeout);
    clearTimeout(stopTimer);
    daemon?.terminate();
    release();
  };

  /** @param {number} id @param {string} method @param {object} params */
  function request(id, method, params) {
    daemon?.send(JSON.stringify({ id, method, params }));
  }

  /** @param {string} [reason] */
  function finish(reason) {
    if (ended || closing) return;
    closing = true;
    clearInterval(heartbeat);
    clearTimeout(timeout);
    if (browser.readyState === WebSocket.OPEN) browser.close(reason ? 4010 : 1000, reason);
    if (daemon?.readyState !== WebSocket.OPEN || (state !== 'active' && state !== 'starting')) return dispose();
    // Stop only a call that the daemon accepted. A rejected start can mean someone else owns it.
    stopTimer = setTimeout(dispose, 5000);
    if (state === 'active') stop();
  }

  function stop() {
    state = 'stopping';
    request(4, 'thread/realtime/stop', { threadId });
  }

  /** @param {unknown} result */
  function loaded(result) {
    if (!isRecord(result) || !Array.isArray(result.data)) return finish('Cannot read the Codex thread list.');
    if (!result.data.includes(threadId)) {
      if (typeof result.nextCursor === 'string' && result.nextCursor !== '') {
        request(2, 'thread/loaded/list', { cursor: result.nextCursor });
        return;
      }
      return finish('This tab is not connected to the local Codex app-server.');
    }
    state = 'starting';
    request(3, 'thread/realtime/start', {
      threadId, voiceSessionId: randomUUID(), outputModality: 'audio', version: 'v3',
      // Match the CLI's conversational start. The backing thread still has its full history.
      includeStartupContext: false, delegationAckFiller: true,
      transport: { type: 'webrtc', sdp: offer },
    });
    offer = '';
  }

  /** @param {import('ws').RawData} raw */
  function receive(raw) {
    const event = decode(raw);
    if (!isRecord(event) || ended) return;
    if (event.id === 4 && state === 'stopping') return dispose();
    if (event.error !== undefined && event.id !== undefined) {
      state = 'waiting';
      if (closing) return dispose();
      return finish('Codex declined voice. Check voice availability and the app-server version.');
    }
    if (event.id === 3 && state === 'starting') {
      state = 'active';
      if (closing) stop();
      return;
    }
    if (closing) return;
    if (event.id === 1 && state === 'waiting') {
      state = 'loading';
      daemon?.send(JSON.stringify({ method: 'initialized' }));
      request(2, 'thread/loaded/list', {});
      return;
    }
    if (event.id === 2 && state === 'loading') return loaded(event.result);
    if (!isRecord(event.params) || event.params.threadId !== threadId || (state !== 'active' && state !== 'starting')) return;
    if (event.method === 'thread/realtime/closed') {
      state = 'waiting';
      return finish();
    }
    if (event.method === 'thread/realtime/error') return finish('Codex voice failed. Check your connection and try again.');
    if (answered && browser.readyState === WebSocket.OPEN) caption(event.method, event.params);
    if (event.method === 'thread/realtime/sdp' && !answered && typeof event.params.sdp === 'string') {
      answered = true;
      clearTimeout(timeout);
      if (browser.readyState === WebSocket.OPEN) browser.send(JSON.stringify({ sdp: event.params.sdp }));
    }
  }

  browser.on('close', () => finish());
  browser.on('error', () => finish());
  browser.once('message', (raw) => {
    const message = decode(raw);
    if (!isRecord(message) || typeof message.sdp !== 'string' || !message.sdp.startsWith('v=0') || !message.sdp.includes('\nm=audio ')) return finish('Invalid voice offer.');
    offer = message.sdp;
    const connection = connect();
    daemon = connection;
    connection.on('error', () => finish('Cannot reach the local Codex app-server.'));
    connection.on('close', () => {
      if (!closing) finish('Codex app-server disconnected.');
      dispose();
    });
    connection.on('message', receive);
    connection.once('open', () => request(1, 'initialize', {
      clientInfo: { name: 'agent_lampboard', version: '0.1.0' }, capabilities: { experimentalApi: true },
    }));
  });
  return { close: () => finish() };
}

/** @param {() => WebSocket} connect */
export function createVoiceGateway(connect) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  /** @type {Map<string, ReturnType<typeof call>>} */
  const calls = new Map();
  return {
    /**
     * @param {import('node:http').IncomingMessage} request
     * @param {import('node:stream').Duplex} socket
     * @param {Buffer} head
     * @param {string} threadId
     */
    upgrade(request, socket, head, threadId) {
      sockets.handleUpgrade(request, socket, head, (browser) => {
        if (calls.has(threadId)) {
          browser.close(4009, 'Voice is already active in another window.');
          return;
        }
        calls.set(threadId, call(browser, threadId, connect, () => calls.delete(threadId)));
      });
    },
    close() {
      for (const active of calls.values()) active.close();
      sockets.close();
    },
  };
}
