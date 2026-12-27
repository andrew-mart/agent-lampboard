import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage, HTMLElement: window.HTMLElement, File: window.File, Blob: window.Blob, FileReader: window.FileReader });
const { openComposer } = await import('../test-support/composer.js');

const sessionId = '7a1c3e50-5555-4666-8777-988899990000';
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

/** The box of the session, as a page opens it. */
const opened = () => openComposer(sessionId);

const idle = { state: 'live', status: 'idle', pane: 'w1:p1' };
/**
 * The viewer as the box asks it, with nothing set aside for later.
 * @param {object} [says]
 * @param {() => object} [says.live] - of the session's terminal: idle, unless told
 * @param {(address: string, told: Record<string, unknown>) => object} [says.reply] - to what it is told: that is nothing, unless told
 */
function viewerSays({ live = () => idle, reply = (address) => assert.fail(`told of ${address}`) } = {}) {
  Object.assign(globalThis, {
    matchMedia: () => ({ matches: false }),
    // a box opened with a draft waits a frame
    requestAnimationFrame: (/** @type {() => void} */ callback) => setTimeout(callback, 0),
    fetch: async (/** @type {string} */ address, /** @type {RequestInit | undefined} */ init) => {
      if (init?.method === 'POST') return Response.json(reply(address, JSON.parse(String(init.body))));
      return Response.json(address.startsWith('/api/live') ? live() : []);
    },
  });
}

// The clear button empties the box — a long text gone at a press, where a phone has no Ctrl+A — and its draft with it:
// the box opened again stays empty
test('composer_Should_EmptyTheBoxAndItsDraft_When_ClearIsPressed', async (t) => {
  viewerSays();
  const composer = opened();
  t.after(() => composer.dispose());
  window.document.body.append(composer.element);
  await settled();
  const box = composer.element.querySelector('.composer-input');
  const clear = composer.element.querySelector('.composer-clear');
  assert.ok(box instanceof window.HTMLTextAreaElement && clear instanceof window.HTMLButtonElement);
  box.value = 'Check the totals of last month\nRound the taxes to cents\nSend the report to the team';
  box.dispatchEvent(new window.Event('input', { bubbles: true }));

  clear.click();
  const emptied = box.value;
  composer.dispose();
  composer.element.remove();
  const again = opened();
  t.after(() => again.dispose());
  const reopened = again.element.querySelector('.composer-input');

  assert.deepEqual({ emptied, reopened: reopened instanceof window.HTMLTextAreaElement ? reopened.value : 'no box' }, { emptied: '', reopened: '' });
});

// The clear button shows only while the box holds something to clear: an empty box offers none
test('composer_Should_OfferClear_OnlyWhileTheBoxHoldsText', async (t) => {
  viewerSays();
  const composer = opened();
  t.after(() => composer.dispose());
  window.document.body.append(composer.element);
  await settled();
  const box = composer.element.querySelector('.composer-input');
  const clear = composer.element.querySelector('.composer-clear');
  assert.ok(box instanceof window.HTMLTextAreaElement && clear instanceof window.HTMLButtonElement);
  const empty = clear.hidden;
  box.value = 'Round the taxes to cents';
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
  const typed = clear.hidden;
  clear.click();

  assert.deepEqual({ empty, typed, cleared: clear.hidden }, { empty: true, typed: false, cleared: true });
});

test('The Clear CLI input menu action targets the open session once and preserves the browser draft', async (t) => {
  /** @type {unknown[]} */
  const posts = [];
  viewerSays({
    live: () => ({ ...idle, status: 'busy' }),
    reply(address, told) {
      posts.push([address, told]);
      return { ok: true, cleared: true };
    },
  });
  const composer = opened();
  t.after(() => { composer.dispose(); window.localStorage.clear(); });
  await settled();
  const input = composer.element.querySelector('.composer-input');
  assert.ok(input instanceof window.HTMLTextAreaElement);
  input.value = 'Keep this draft';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  const button = composer.clearCli;
  assert.ok(button instanceof window.HTMLButtonElement);
  button.click();
  button.click();
  await settled();
  assert.deepEqual(posts, [['/api/input/clear', { session: sessionId }]]);
  assert.equal(input.value, 'Keep this draft');
  assert.equal(window.localStorage.getItem('viewer.draft.' + sessionId), 'Keep this draft');
  assert.match(composer.element.querySelector('.composer-status')?.textContent ?? '', /CLI input cleared/);
});

test('Opening Claude models loads the native choices at once without sending or clearing the browser draft', async (t) => {
  /** @type {unknown[]} */
  const posts = [];
  const menu = { id: 'models', lines: ['Select model'], sessionOnly: true, options: [{ number: '1', label: 'Opus', current: true }], ways: [{ label: 'Cancel', leaves: true }] };
  viewerSays({
    live: () => ({ ...idle, dialog: posts.length > 0 ? menu : undefined }),
    reply(address, { session, text, phrase }) {
      posts.push({ address, session, text, phrase });
      return { ok: true, pane: 'w1:p1' };
    },
  });
  const composer = opened();
  t.after(() => { composer.dispose(); window.localStorage.clear(); });
  await settled();
  const box = composer.element.querySelector('.composer-input');
  assert.ok(box instanceof window.HTMLTextAreaElement);
  box.value = 'Draft';
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(await composer.box.typeCommand('/model'), true);
  assert.deepEqual(posts, [{ address: '/api/send', session: sessionId, text: '/model', phrase: false }]);
  assert.equal(composer.element.querySelector('.dialog-option-label')?.textContent, 'Opus');
  assert.equal(box.value, 'Draft');
  assert.equal(localStorage.getItem('viewer.draft.' + sessionId), 'Draft');
});

test('Voice is offered beside the prompt only in Codex and never captures audio on page load', async (t) => {
  let captures = 0;
  viewerSays();
  Object.defineProperty(window.navigator, 'mediaDevices', { value: { getUserMedia: () => { captures++; } }, configurable: true });
  const codex = openComposer(sessionId, { agent: 'codex' });
  const claude = opened();
  t.after(() => { codex.dispose(); claude.dispose(); });
  await settled();
  const button = '[aria-label="Start voice mode"]';
  assert.ok(codex.element.querySelector(button));
  assert.equal(claude.element.querySelector(button), null);
  assert.equal(captures, 0);
});

test('Leaving the Codex session while the browser asks for permission stops a late microphone track', async () => {
  let captures = 0;
  let stopped = 0;
  const local = { getTracks: () => [{ stop: () => { stopped++; } }] };
  viewerSays();
  Object.defineProperty(window.navigator, 'mediaDevices', { value: { getUserMedia: async () => { captures++; await settled(); return local; } }, configurable: true });
  const view = openComposer(sessionId, { agent: 'codex' });
  await settled();
  const mic = view.element.querySelector('[aria-label="Start voice mode"]');
  assert.ok(mic instanceof window.HTMLButtonElement);
  mic.click();
  view.dispose();
  await settled();
  assert.deepEqual({ captures, stopped }, { captures: 1, stopped: 1 });
});

test('Voice waits for Codex readiness before enabling the microphone, supports mute and releases it on End', async (t) => {
  const events = new window.EventTarget();
  const log = { socket: '', sent: '', answer: '', stopped: false, closed: false, disconnected: false };
  const track = { enabled: true, stop: () => { log.stopped = true; }, addEventListener: () => {} };
  const local = { getTracks: () => [track], getAudioTracks: () => [track] };
  Object.defineProperty(window.navigator, 'mediaDevices', { value: { getUserMedia: async () => local }, configurable: true });
  class Peer extends window.EventTarget {
    connectionState = 'new';
    localDescription = { sdp: 'offer' };
    addTrack() {}
    createDataChannel() { return events; }
    async getStats() { return new Map([['microphone', { type: 'media-source', kind: 'audio', audioLevel: 0.3 }]]); }
    async createOffer() { return this.localDescription; }
    async setLocalDescription() {}
    async setRemoteDescription(/** @type {{sdp:string}} */ answer) {
      log.answer = answer.sdp;
      this.connectionState = 'connected';
      this.dispatchEvent(new window.Event('connectionstatechange'));
    }
    close() { log.disconnected = true; }
  }
  class Signal extends window.EventTarget {
    constructor(/** @type {string} */ url) {
      super();
      log.socket = String(url);
      queueMicrotask(() => this.dispatchEvent(new window.Event('open')));
    }
    send(/** @type {string} */ value) {
      log.sent = JSON.parse(value).sdp;
      this.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify({ sdp: 'reply' }) }));
      this.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify({ speaker: 'assistant', caption: 'Blue lantern' }) }));
    }
    close() { log.closed = true; }
  }
  Object.assign(window, { RTCPeerConnection: Peer, WebSocket: Signal });
  viewerSays();
  const view = openComposer(sessionId, { agent: 'codex' });
  t.after(() => view.dispose());
  const press = (/** @type {string} */ label) => {
    const target = view.element.querySelector(`[aria-label="${label}"]`);
    assert.ok(target instanceof window.HTMLButtonElement && !target.disabled, label);
    target.click();
  };
  await settled();
  press('Start voice mode');
  await settled();
  assert.equal(log.answer, 'reply');
  assert.equal(track.enabled, false);
  events.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify({ type: 'session.started' }) }));
  await settled();
  assert.equal(track.enabled, true);
  assert.match(view.element.textContent, /Blue lantern/);
  const meter = view.element.querySelector('[aria-label="Microphone level"]');
  assert.ok(meter instanceof window.HTMLElement);
  assert.ok(Number(meter.getAttribute('aria-valuenow')) > 0);
  press('Mute microphone');
  assert.equal(track.enabled, false);
  assert.equal(meter.getAttribute('aria-valuenow'), '0');
  press('Unmute microphone');
  assert.equal(track.enabled, true);
  const leadsBackTo = view.element.querySelector('.voice-origin')?.getAttribute('href');
  press('End voice mode');
  assert.doesNotMatch(view.element.textContent, /Blue lantern/);
  assert.deepEqual(log, { socket: `ws://localhost/api/voice?session=${sessionId}`, sent: 'offer', answer: 'reply', stopped: true, closed: true, disconnected: true });
  assert.equal(leadsBackTo, `#/${sessionId}`);
});
