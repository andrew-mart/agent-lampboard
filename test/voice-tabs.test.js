import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement, localStorage: window.localStorage,
  matchMedia: () => ({ matches: false }),
  fetch: async () => new Response(JSON.stringify({ state: 'live', status: 'idle', pane: 'w1:p1' })),
});
const { createVoiceDock } = await import('../public/view/voice.js');
const { createComposer } = await import('../public/view/composer-view.js');
const { createAsideStore } = await import('../public/view/aside-store.js');

const settled = () => new Promise((done) => setTimeout(done, 20));

/** @param {import('node:test').TestContext} t @param {() => void} [onChange] */
function browser(t, onChange) {
  /** @type {Map<string, {enabled: boolean, stopped: boolean}>} */
  const tracks = new Map();
  let captures = 0;
  let statsReads = 0;
  /** @type {string[]} */
  const opened = [];
  /** @type {string[]} */
  const closed = [];
  function capture() {
    const track = { label: 'Desk microphone', getSettings: () => ({ deviceId: 'desk' }), enabled: true, stopped: false, addEventListener() {}, stop() { this.stopped = true; } };
    return { getTracks: () => [track], getAudioTracks: () => [track], clone: capture };
  }
  const devices = Object.assign(new window.EventTarget(), { getUserMedia: async () => { captures++; return capture(); } });
  Object.defineProperty(window.navigator, 'mediaDevices', { value: devices, configurable: true });
  class Peer extends window.EventTarget {
    connectionState = 'new';
    localDescription = { sdp: 'offer' };
    addTrack(/** @type {unknown} */ _track, /** @type {ReturnType<typeof capture>} */ stream) {
      const track = stream.getAudioTracks()[0];
      assert.ok(track);
      tracks.set(String(tracks.size), track);
    }
    events = new window.EventTarget();
    createDataChannel() { return this.events; }
    async createOffer() { return this.localDescription; }
    async getStats() { statsReads++; return new Map(); }
    async setLocalDescription() {}
    async setRemoteDescription() {
      this.events.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify({ type: 'session.started' }) }));
      this.connectionState = 'connected';
      this.dispatchEvent(new window.Event('connectionstatechange'));
    }
    close() {}
  }
  class Signal extends window.EventTarget {
    constructor(/** @type {string} */ url) {
      super();
      this.session = new URL(url).searchParams.get('session') ?? '';
      opened.push(this.session);
      queueMicrotask(() => this.dispatchEvent(new window.Event('open')));
    }
    send() { this.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify({ sdp: 'answer' }) })); }
    close() { closed.push(this.session); }
  }
  Object.assign(window, { WebSocket: Signal, RTCPeerConnection: Peer });
  const voices = createVoiceDock(undefined, onChange);
  const asides = createAsideStore();
  window.document.body.append(voices.element);
  /** @type {ReturnType<typeof createComposer> | undefined} */
  let view;
  /** @param {string} id */
  const visit = async (id) => {
    view?.element.remove();
    view?.dispose();
    view = createComposer(id, { voices, agent: 'codex', focusBox: 'no', placeOf: () => undefined, asides, onSent: () => undefined, onDialog: () => undefined });
    window.document.body.append(view.element);
    await settled();
  };
  /** @param {string} label @param {ParentNode} [host] */
  const press = async (label, host = window.document) => {
    const button = host.querySelector(`button[aria-label="${label}"]:not([hidden])`);
    assert.ok(button instanceof window.HTMLButtonElement && !button.disabled, label);
    button.click();
    await settled();
  };
  t.after(() => { view?.dispose(); window.dispatchEvent(new window.Event('pagehide')); window.document.body.replaceChildren(); });
  return { voices, opened, closed, visit, press, tracks, devices, captures: () => captures, statsReads: () => statsReads };
}

test('A muted voice call stops sampling and resumes without another microphone request', async (t) => {
  const { visit, press, statsReads, captures, closed } = browser(t);
  await visit('first');
  await press('Start voice mode');
  await press('Mute microphone');
  const paused = statsReads();
  assert.ok(paused > 0);
  await new Promise((done) => setTimeout(done, 350));
  assert.equal(statsReads(), paused);
  await press('Unmute microphone');
  assert.ok(statsReads() > paused);
  assert.equal(captures(), 1);
  assert.deepEqual(closed, []);
});

test('A hidden call keeps audio live and resumes the meter once when the page returns', async (t) => {
  const { visit, press, statsReads, tracks, closed } = browser(t);
  let visible = true;
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => visible ? 'visible' : 'hidden' });
  t.after(() => { Reflect.deleteProperty(window.document, 'visibilityState'); });
  await visit('first');
  await press('Start voice mode');
  visible = false;
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  const hidden = statsReads();
  await new Promise((done) => setTimeout(done, 350));
  assert.equal(statsReads(), hidden);
  assert.equal(tracks.get('0')?.enabled, true);
  assert.deepEqual(closed, []);
  visible = true;
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(statsReads(), hidden + 1);
});

test('Desktop voice shows the captured microphone and default output even while muted', async (t) => {
  const { voices, devices, visit, press, captures } = browser(t);
  Object.assign(devices, { enumerateDevices: async () => [
    { kind: 'audioinput', deviceId: 'default', label: 'Laptop microphone' },
    { kind: 'audiooutput', deviceId: 'other', label: 'Monitor' },
    { kind: 'audiooutput', deviceId: 'default', label: 'USB headphones' },
  ] });
  await visit('first');
  await press('Start voice mode');
  const names = () => [...voices.element.querySelectorAll('.voice-device')].map((node) => node.textContent);
  assert.deepEqual(names(), ['Desk microphone', 'USB headphones']);
  await press('Mute microphone');
  assert.deepEqual(names(), ['Desk microphone', 'USB headphones']);
  assert.equal(voices.element.querySelector('.voice-status')?.textContent, 'Microphone muted');
  assert.equal(captures(), 1);
});

test('A phone call lists no devices until the viewport switches to desktop', async (t) => {
  const { voices, devices, visit, press } = browser(t);
  const mobile = Object.assign(new window.EventTarget(), { matches: true });
  const original = globalThis.matchMedia;
  Object.assign(globalThis, { matchMedia: () => mobile });
  t.after(() => { globalThis.matchMedia = original; });
  let queries = 0;
  Object.assign(devices, { enumerateDevices: async () => { queries++; return []; } });
  const visible = () => voices.element.querySelectorAll('.voice-devices:not([hidden]) .voice-device').length;
  await visit('first');
  await press('Start voice mode');
  assert.deepEqual({ queries, labels: visible() }, { queries: 0, labels: 0 });
  mobile.matches = false;
  mobile.dispatchEvent(new window.Event('change'));
  await settled();
  assert.deepEqual({ queries, labels: visible() }, { queries: 1, labels: 2 });
  mobile.matches = true;
  mobile.dispatchEvent(new window.Event('change'));
  assert.equal(visible(), 0);
});

test('Desktop voice follows the playback device and ignores an older device list and changes after End', async (t) => {
  const { voices, devices, visit, press, captures } = browser(t);
  let queries = 0;
  let finish = () => {};
  const previous = new Promise((resolve) => {
    finish = () => resolve([{ kind: 'audiooutput', deviceId: 'usb', label: 'Old name' }]);
  });
  Object.assign(devices, { enumerateDevices: async () => ++queries === 1 ? previous : [
    { kind: 'audiooutput', deviceId: 'default', label: 'Laptop speakers' },
    { kind: 'audiooutput', deviceId: 'usb', label: 'Studio speakers' },
  ] });
  await visit('first');
  await press('Start voice mode');
  const playback = voices.element.querySelector('audio');
  assert.ok(playback);
  Object.defineProperty(playback, 'sinkId', { value: 'usb' });
  devices.dispatchEvent(new window.Event('devicechange'));
  await settled();
  finish();
  await settled();
  assert.equal(voices.element.querySelector('.voice-device:last-child')?.textContent, 'Studio speakers');
  assert.equal(captures(), 1);
  await press('End voice mode');
  devices.dispatchEvent(new window.Event('devicechange'));
  assert.equal(queries, 2);
  assert.equal(voices.element.querySelector('.voice-device'), null);
});

test('Returning to the call updates the default microphone and leaves an undisclosed output unnamed', async (t) => {
  const { voices, devices, visit, press, tracks } = browser(t);
  Object.assign(devices, { enumerateDevices: async () => [
    { kind: 'audioinput', deviceId: 'default', label: 'Headset microphone' },
    { kind: 'audiooutput', deviceId: 'unrelated', label: 'External monitor' },
  ] });
  await visit('first');
  await press('Start voice mode');
  const track = tracks.get('0');
  assert.ok(track);
  Object.assign(track, { getSettings: () => ({ deviceId: 'default' }) });
  window.dispatchEvent(new window.Event('focus'));
  await settled();
  assert.deepEqual([...voices.element.querySelectorAll('.voice-device')].map((node) => node.textContent), ['Headset microphone', 'System default']);
});

test('A connected voice call survives visiting another Codex tab and coming back to its original chat', async (t) => {
  const { voices, visit, press, opened, closed, tracks } = browser(t);
  await visit('first');
  await press('Start voice mode');
  await visit('second');
  assert.deepEqual(closed, []);
  assert.equal(tracks.get('0')?.enabled, true);
  assert.ok(voices.element.querySelector('.voice-panel:not([hidden]) a[href="#/first"]'));
  await visit('first');
  assert.deepEqual(opened, ['first']);
  assert.ok(!document.querySelector('.composer-voice:not([hidden])'));
  await press('End voice mode');
  assert.deepEqual(closed, ['first']);
});

test('Mute holds the first conversation while the second speaks, then Unmute transfers the only live microphone', async (t) => {
  const { voices, visit, press, opened, closed, tracks } = browser(t);
  await visit('first');
  await press('Start voice mode');
  await press('Mute microphone');
  await visit('second');
  await press('Start voice mode');
  const enabled = () => [...tracks.values()].map((track) => track.enabled && !track.stopped);
  assert.deepEqual(enabled(), [false, true]);
  assert.deepEqual(opened, ['first', 'second']);
  await visit('first');
  const active = voices.element.querySelector('.voice-panel.here');
  assert.ok(active);
  await press('Unmute microphone', active);
  assert.deepEqual(enabled(), [true, false]);
  assert.deepEqual(closed, []);
  await press('End voice mode', active);
  assert.deepEqual(closed, ['first']);
  assert.deepEqual(enabled(), [false, false]);
  await press('Unmute microphone');
  assert.deepEqual(enabled(), [false, true]);
  window.dispatchEvent(new window.Event('pagehide'));
  assert.deepEqual(closed, ['first', 'second']);
});

test('A second voice tab reuses the microphone without a second getUserMedia request and takes over on connection', async (t) => {
  const { captures, tracks, visit, press } = browser(t);
  await visit('first');
  await press('Start voice mode');
  await visit('second');
  await press('Start voice mode');
  assert.equal(captures(), 1);
  assert.equal(tracks.get('0')?.enabled, false);
  assert.equal(tracks.get('1')?.enabled, true);
});

test('Closing the originating terminal releases a background voice call while an unavailable layout does not', async (t) => {
  const { voices, visit, press, closed } = browser(t);
  await visit('first');
  await press('Start voice mode');
  await visit('second');
  voices.update({ herdr: false, workspaces: [] });
  assert.deepEqual(closed, []);
  voices.update({ herdr: true, workspaces: [] });
  assert.deepEqual(closed, ['first']);
  assert.equal(voices.element.querySelector('.voice-panel:not([hidden])'), null);
});

test('Voice lamps update immediately on connecting, switching the microphone, muting and ending each call', async (t) => {
  /** @type {import('../public/model/herdr.js').HerdrLayout} */
  const layout = { herdr: true, workspaces: [{ id: 'w1', number: 1, label: 'Web', status: 'idle', activeTab: 'first',
    tabs: ['first', 'second'].map((id, index) => ({ id, number: index + 1, label: id, status: 'idle', panes: [
      { id, agent: 'codex', session: id, title: id, status: 'idle', size: undefined, activity: undefined },
    ] })),
  }] };
  /** @type {(string | undefined)[]} */
  let seen = [];
  const { voices, visit, press } = browser(t, () => {
    seen = voices.withLamps(layout).workspaces.flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes.map((pane) => pane.voice)));
  });
  await visit('first');
  await press('Start voice mode');
  assert.deepEqual(seen, ['live', undefined]);
  await visit('second');
  assert.deepEqual(seen, ['live', undefined]);
  await press('Start voice mode');
  assert.deepEqual(seen, ['muted', 'live']);
  await press('Mute microphone');
  assert.deepEqual(seen, ['muted', 'muted']);
  const first = voices.element.querySelector('.voice-panel:not(.here)');
  assert.ok(first);
  await press('Unmute microphone', first);
  assert.deepEqual(seen, ['live', 'muted']);
  await press('End voice mode', first);
  assert.deepEqual(seen, [undefined, 'muted']);
  window.dispatchEvent(new window.Event('pagehide'));
  await settled();
  assert.deepEqual(seen, [undefined, undefined]);
});
