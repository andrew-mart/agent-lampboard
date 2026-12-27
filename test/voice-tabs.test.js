import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { giveDialogs } from '../test-support/browser-dialogs.js';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement, localStorage: window.localStorage,
  matchMedia: () => ({ matches: false }),
  fetch: async () => new Response(JSON.stringify({ state: 'live', status: 'idle', pane: 'w1:p1' })),
});
giveDialogs(window);
const { createVoiceDock } = await import('../public/view/voice.js');
const { pageAround } = await import('../test-support/around-view.js');
const { openComposer } = await import('../test-support/composer.js');

const settled = () => new Promise((done) => setTimeout(done, 20));

/** @param {import('node:test').TestContext} t @param {(calls: import('../public/model/lamps.js').Calls) => void} [onChange] */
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
  /** @type {EventTarget | undefined} */
  let activeSocket;
  class Signal extends window.EventTarget {
    constructor(/** @type {string} */ url) {
      super();
      this.session = new URL(url).searchParams.get('session') ?? '';
      opened.push(this.session);
      activeSocket=this;
      queueMicrotask(() => this.dispatchEvent(new window.Event('open')));
    }
    send() { this.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify({ sdp: 'answer' }) })); }
    close() { closed.push(this.session); }
  }
  Object.assign(window, { WebSocket: Signal, RTCPeerConnection: Peer });
  const page = pageAround(window);
  t.after(page.leave);
  const voices = createVoiceDock(onChange === undefined ? {} : { onChange }, page.overlays);
  window.document.body.append(voices.element);
  /** @type {ReturnType<typeof openComposer> | undefined} */
  let view;
  /** @param {string} id */
  const visit = async (id) => {
    view?.element.remove();
    view?.voiceOptions?.remove();
    view?.dispose();
    view = openComposer(id, { voices, agent: 'codex' });
    // the options are the session header's: in its menu
    window.document.body.append(view.element, ...(view.voiceOptions === undefined ? [] : [view.voiceOptions]));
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
  const serverClosed=()=>activeSocket?.dispatchEvent(new window.CloseEvent('close',{code:1000}));
  return { page, view: () => view, voices, opened, closed, visit, press, tracks, devices, serverClosed, captures: () => captures, statsReads: () => statsReads };
}

test('The voice and meeting options are handed to the page\'s menu, the microphone alone staying by the box', async (t) => {
  const { view, visit } = browser(t);
  await visit('first');
  const shown = [...(view()?.element.querySelectorAll('.composer-tools button') ?? [])].map((one) => one.getAttribute('aria-label'));
  assert.ok(shown.includes('Start voice mode') && !shown.includes('Voice and meeting options'), shown.join(', '));
  assert.equal(view()?.voiceOptions?.title, 'Voice and meeting options');
});

test('The voice and meeting options go at a press beside them, and have what was written in them as they are opened again', async (t) => {
  const { page, visit, press } = browser(t);
  const options = () => window.document.querySelector('dialog[open]');
  const context = () => {
    const box = options()?.querySelector('textarea');
    assert.ok(box instanceof window.HTMLTextAreaElement);
    return box;
  };
  await visit('first');
  await press('Voice and meeting options');
  context().value = 'Talk of the clock';

  page.press(options());
  const beside = options();
  await press('Voice and meeting options');

  assert.deepEqual([beside, context().value], [null, 'Talk of the clock']);
});

test('The voice and meeting options are put away as they lead on to the notes of a meeting, and by their own button', async (t) => {
  const { visit, press } = browser(t);
  const dialogs = () => [...window.document.querySelectorAll('dialog[open]')].map((one) => one.getAttribute('aria-label'));
  await visit('first');

  const seen = [];
  for (const button of ['Voice and meeting options', 'Close voice settings', 'Voice and meeting options', 'Follow this call', 'Hide meeting reader']) {
    await press(button);
    seen.push(dialogs());
  }

  assert.deepEqual(seen, [['Voice and meeting options'], [], ['Voice and meeting options'], ['Live meeting'], []]);
});

test('Meeting setup starts a silent call with both inputs, without changing ordinary voice',async t=>{
  const {visit,press,devices,tracks,captures,serverClosed}=browser(t);
  await visit('first');
  const pc=Object.assign(new window.EventTarget(),{label:'PC',enabled:true,stop(){}});
  const screen=Object.assign(new window.EventTarget(),{stop(){}});
  Object.assign(devices,{getDisplayMedia:async()=>({getTracks:()=>[pc,screen],getAudioTracks:()=>[pc],getVideoTracks:()=>[screen]})});
  const mixed=Object.assign(new window.EventTarget(),{label:'mixed',enabled:true,stop(){},getSettings:()=>({})});
  Object.assign(window,{AudioContext:class {
    createMediaStreamDestination(){return {stream:{getAudioTracks:()=>[mixed],getTracks:()=>[mixed]}};}
    createMediaStreamSource(){return {connect(){}};}
    async close(){}
    async resume(){}
  }});
  await press('Voice and meeting options');
  const source=window.document.querySelector('.meeting-source');
  assert.ok(source instanceof window.HTMLSelectElement);
  source.value='both';
  await press('Start with these settings');
  assert.equal(captures(),1);
  assert.equal(tracks.get('0'),mixed);
  await press('Mute all audio');
  assert.equal(mixed.enabled,false);
  await press('End voice mode');
  serverClosed();
  await press('Hide meeting reader');
  await press('Start voice mode');
  assert.equal(captures(),2);
});

test('Meeting reader follows a call without requesting audio and updates the same section without removing another one',async t=>{
  const {visit,press,captures}=browser(t);
  let reader=/** @type {EventTarget|undefined} */(undefined);
  class ReadSocket extends window.EventTarget {
    constructor(/** @type {string} */ url) {
      super(); assert.equal(new URL(url).searchParams.get('watch'),'1');
      reader=this;
    }
    close(){}
  }
  Object.assign(window,{WebSocket:ReadSocket});
  await visit('first');
  await press('Voice and meeting options');
  await press('Follow this call');
  assert.equal(captures(),0);
  assert.ok(reader);
  const event=(/** @type {object} */ message)=>reader?.dispatchEvent(new window.MessageEvent('message',{data:JSON.stringify(message)}));
  const section={id:1,title:'Queue',text:'Retry once',status:'ready',draft:'',line:1};
  event({kind:'snapshot',rows:[],sections:[section,{...section,id:2,title:'Cache',text:'TTL 10s'}]});
  event({kind:'section',section:{...section,text:'Retry twice <img onerror=alert()>'}});
  const parts=window.document.querySelectorAll('.meeting-section');
  assert.equal(parts.length,2);
  assert.match(parts[0]?.textContent ?? '',/Retry twice/);
  assert.equal(parts[0]?.querySelector('img'),null);
  assert.match(parts[1]?.textContent ?? '',/TTL 10s/);
});

test('Following a document shows live words before a writer starts and keeps the latest line while an old answer finishes',async t=>{
  const {visit,press}=browser(t);
  const channel=new window.EventTarget();
  Object.assign(window,{WebSocket:class {constructor(){return Object.assign(channel,{close(){}});}}});
  await visit('a');
  await press('Voice and meeting options');
  await press('Follow this call');
  const publish=(/** @type {object} */ message)=>channel.dispatchEvent(new window.MessageEvent('message',{data:JSON.stringify(message)}));
  publish({kind:'snapshot',documentMode:true,sections:[],rows:[{id:1,text:'First'}]});
  const latest=window.document.querySelector('.meeting-latest');
  assert.ok(latest instanceof window.HTMLElement && !latest.hidden);
  publish({kind:'row',row:{id:2,text:'Second'}});
  publish({kind:'row',row:{id:1,text:'First',state:'quiet'}});
  assert.equal(latest.textContent,'Second');
  publish({kind:'section',section:{id:1,title:'New topic',text:'Value',draft:'',status:'ready'}});
  assert.equal(window.document.querySelector('.meeting-topics button')?.textContent,'New topic');
});

test('Ending the meeting from the reader releases the input immediately and keeps the view while notes finish',async t=>{
  const {visit,press,tracks}=browser(t);
  await visit('first');
  await press('Voice and meeting options');
  await press('Start with these settings');
  await press('End meeting');
  assert.equal(tracks.get('0')?.stopped,true);
  assert.match(window.document.querySelector('.meeting-reader .meeting-note')?.textContent ?? '',/Finishing/);
});

test('Saved meeting sections are readable on a second device with no live call or microphone',async t=>{
  const {visit,press,captures}=browser(t);
  await visit('notes');
  const previous=globalThis.fetch;
  t.after(()=>{globalThis.fetch=previous;});
  globalThis.fetch=async input=>{
    const url=new URL(String(input),'http://localhost');
    assert.equal(url.searchParams.get('session'),'notes');
    const data=url.searchParams.has('meeting') ? [{id:1,title:'Queue policy',text:'Retry once',revision:2}] : [{meeting:'record',started:1234,count:1}];
    return new Response(JSON.stringify(data));
  };
  await press('Voice and meeting options');
  await press('Saved meetings');
  assert.match(window.document.querySelector('.meeting-section')?.textContent ?? '',/Retry once/);
  assert.equal(captures(),0);
});

test('Saved meeting journal compares published revisions and keeps transcript markup inert',async t=>{
  const {visit,press,captures}=browser(t);
  await visit('notes');
  const previous=globalThis.fetch;
  t.after(()=>{globalThis.fetch=previous;});
  globalThis.fetch=async input=>{
    const url=new URL(String(input),'http://localhost');
    assert.equal(url.searchParams.get('session'),'notes');
    const rows=[
      {seq:1,at:1,kind:'speech',text:'<img onerror=alert()>',lines:'9'},
      {seq:2,at:2,kind:'published',text:'12 min',section:1,revision:1},
      {seq:3,at:3,kind:'published',text:'30 min',section:1,revision:3},
      {seq:4,at:4,kind:'error',text:'Deadline',durationMs:2390},
    ];
    const data=url.searchParams.has('journal') ? rows :
      url.searchParams.has('meeting') ? [{id:1,title:'Timeout',text:'30 min',revision:3}]
        : [{meeting:'record',started:1234,count:1,events:4}];
    return new Response(JSON.stringify(data));
  };
  await press('Voice and meeting options');
  await press('Saved meetings');
  await press('Meeting journal');
  const journal=window.document.querySelector('.meeting-journal');
  assert.equal(journal?.querySelectorAll('article').length,4);
  assert.match(journal?.textContent ?? '',/Deadline/);
  const old=journal?.querySelector('[data-seq="3"] details');
  assert.match(old?.textContent ?? '',/12 min/);
  assert.equal(journal?.querySelector('img'),null);
  assert.equal(captures(),0);
});

test('Recording the journal is visible in the start form and disabled when saving a document is off',async t=>{
  const {visit,press}=browser(t);
  await visit('notes');
  await press('Voice and meeting options');
  const box=window.document.querySelector('input.meeting-journal-choice');
  const save=window.document.querySelector('.meeting-store input');
  assert.ok(box instanceof window.HTMLInputElement && box.checked && !box.disabled);
  assert.ok(save instanceof window.HTMLInputElement);
  save.click();
  assert.ok(box.disabled);
  save.click();
  assert.equal(box.disabled,false);
});

test('Meeting setup requires an explicit project choice and sends the selected profile, saved meeting, and confirmed commit',async t=>{
  const {visit,press}=browser(t);
  await visit('notes');
  const previous=globalThis.fetch;
  t.after(()=>{globalThis.fetch=previous;});
  const project={folder:'D:/shop',revision:'a'.repeat(40)};
  globalThis.fetch=async input=>{
    const url=new URL(String(input),'http://localhost');
    assert.equal(url.searchParams.get('session'),'notes');
    return new Response(JSON.stringify(url.pathname==='/api/meeting-project'?project:[{meeting:'old',count:2,started:1234}]));
  };
  const sent=/** @type {string[]} */([]);
  class Handshake extends window.EventTarget {
    constructor(){super();queueMicrotask(()=>this.dispatchEvent(new window.Event('open')));}
    send(/** @type {string} */ raw){sent.push(raw);}
    close(){}
  }
  Object.assign(window,{WebSocket:Handshake});
  await press('Voice and meeting options');
  const mode=window.document.querySelector('.meeting-profile');
  assert.ok(mode instanceof window.HTMLSelectElement);
  mode.value='grooming';
  await press('Choose project');
  const enabled=window.document.querySelector('.meeting-use-project');
  assert.ok(enabled instanceof window.HTMLInputElement && !enabled.checked && !enabled.disabled);
  enabled.click();
  await press('Load prior meetings');
  const prior=window.document.querySelector('.meeting-prior');
  assert.ok(prior instanceof window.HTMLSelectElement && !prior.value);
  prior.value='old';
  await press('Start with these settings');
  const settings=JSON.parse(sent[0]??'{}').meeting;
  assert.equal(settings.profile,'grooming');
  assert.equal(settings.fast,true);
  assert.deepEqual(settings.project,project);
  assert.equal(settings.prior,'old');
});

test('Ending from a collapsed document reopens it to save, without leaving the microphone active',async t=>{
  const {visit,press,tracks}=browser(t);
  await visit('notes');
  await press('Voice and meeting options');
  await press('Start with these settings');
  await press('Hide meeting reader');
  await press('End voice mode');
  assert.equal(tracks.get('0')?.stopped,true);
  assert.match(window.document.querySelector('.meeting-reader .meeting-note')?.textContent ?? '',/Finishing/);
});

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
  /** @type {(string | undefined)[]} */
  let seen = [];
  const { voices, visit, press } = browser(t, (calls) => {
    seen = ['first', 'second'].map((session) => calls.get(session));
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
