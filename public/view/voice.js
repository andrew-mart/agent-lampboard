// @ts-check
// The microphone and playback device belong to the page, including when the terminal runs on another computer.
import { agentOfSession } from '../model/herdr.js';
import { isRecord } from '../model/narrow.js';
import { sessionAddress } from '../model/page-address.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { pollWhileShown } from './polling.js';
import { captureVoice } from './voice-input.js';
import { settings, action } from './voice-settings.js';
import { meetingReader, voiceUrl } from './meeting-reader.js';
/** @typedef {import('./voice-settings.js').Choices} Choices */

/** @param {string} label @param {string} glyph @param {string} className */
function control(label, glyph, className) {
  return h('button', { className, title: label, attrs: { type: 'button', 'aria-label': label } }, [icon(glyph)]);
}

/** @param {'Input' | 'Output'} kind @param {string} name */
function deviceLabel(kind, name) {
  const label = kind + ' · ' + name;
  return h('span', { className: 'voice-device', title: label, attrs: { role: 'group', 'aria-label': label } }, [
    icon(kind === 'Input' ? 'mic' : 'speaker'), h('span', { className: 'voice-device-name', text: name }),
  ]);
}

/**
 * An empty sinkId routes audio to the browser default. Other outputs can be visible even when
 * the default is hidden, so only identify a speaker by its own id or the explicit default entry.
 * @param {MediaStreamTrack} mic
 * @param {HTMLAudioElement} audio
 * @param {readonly MediaDeviceInfo[]} list
 */
function voiceDeviceNames(mic, audio, list) {
  const source = mic.getSettings?.().deviceId;
  const input = list.find((device) => device.kind === 'audioinput' && device.deviceId === source);
  const sink = audio.sinkId || 'default';
  const output = list.find((device) => device.kind === 'audiooutput' && device.deviceId === sink);
  return {
    input: input?.label || mic.label || 'Microphone',
    output: output?.label || (sink === 'default' ? 'System default' : 'Selected output'),
  };
}

/**
 * @param {HTMLElement} element
 * @param {MediaStreamTrack} mic
 * @param {HTMLAudioElement} audio
 * @param {AbortSignal} signal
 */
function watchVoiceDevices(element, mic, audio, signal) {
  const mobile = matchMedia('(max-width: 820px), (pointer: coarse)');
  const devices = window.navigator.mediaDevices;
  let revision = 0;
  const refresh = async () => {
    const request = ++revision;
    element.hidden = mobile.matches;
    if (mobile.matches) return;
    const list = devices.enumerateDevices ? await devices.enumerateDevices().catch(() => []) : [];
    if (signal.aborted || request !== revision) return;
    const names = voiceDeviceNames(mic, audio, list);
    element.replaceChildren(deviceLabel('Input', names.input), deviceLabel('Output', names.output));
  };
  mobile.addEventListener?.('change', refresh);
  devices.addEventListener?.('devicechange', refresh);
  window.addEventListener('focus', refresh);
  signal.addEventListener('abort', () => {
    mobile.removeEventListener?.('change', refresh);
    devices.removeEventListener?.('devicechange', refresh);
    window.removeEventListener('focus', refresh);
    element.replaceChildren();
    element.hidden = true;
  }, { once: true });
  void refresh();
}

/**
 * Calls outlive the prompt boxes. The page keeps each connected panel and its audio element in place.
 * @param {object} parts
 * @param {(session: string) => string | undefined} [parts.placeOf] - the workspace and the tab a session runs in: its call is
 *   named by them
 * @param {(calls: import('../model/lamps.js').Calls) => void} [parts.onChange] - told the calls connected as one changes, for
 *   the lamps
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createVoiceDock({ placeOf = () => undefined, onChange = () => {} }, overlays) {
  /** @param {string} id */
  const nameOf = (id) => placeOf(id) ?? `Codex · ${id.slice(0, 8)}`;
  const element = h('div', { className: 'voice-dock' });
  /** @type {Map<string, ReturnType<typeof createVoice>>} */
  const calls = new Map();
  /** @type {string | undefined} */
  let shown;
  // Moving the microphone between two calls changes both lamps in the same frame.
  let pending = false;
  function changed() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      /** @type {Map<string, import('../model/herdr.js').VoiceState>} */
      const connected = new Map();
      for (const [session, call] of calls) {
        const state = call.state();
        if (state !== undefined) connected.set(session, state);
      }
      onChange(connected);
    });
  }

  /** @param {string} session */
  function release(session) {
    if (session === shown) return;
    calls.get(session)?.panel.remove();
    calls.delete(session);
  }

  function sharedInput() {
    for (const voice of calls.values()) {
      const copy = voice.copyInput();
      if (copy) return copy;
    }
    return undefined;
  }

  /** @param {string} owner */
  function silenceOthers(owner) {
    for (const [id, voice] of calls) if (id !== owner) voice.mute();
  }

  /** @param {string} session */
  function attach(session) {
    shown = session;
    let voice = calls.get(session);
    if (!voice) {
      voice = createVoice(session, { releaseCall: () => release(session), takeMic: () => silenceOthers(session), sharedInput, changed }, overlays);
      calls.set(session, voice);
      element.append(voice.panel);
    }
    voice.origin.textContent = nameOf(session);
    voice.panel.classList.add('here');
    const call = voice;
    return {
      button: call.button,
      options: call.options,
      onSnapshot: call.onSnapshot,
      stop: call.stop,
      detach() {
        shown = undefined;
        call.panel.classList.remove('here');
        call.detach();
        // A permission prompt may resolve after navigation. Only an established call may stay live.
        if (!call.connected()) call.stop();
      },
    };
  }

  /** @param {import('../model/herdr.js').HerdrLayout} layout */
  function update(layout) {
    if (!layout.herdr) return;
    for (const [id, call] of calls) {
      if (agentOfSession(layout, id) !== 'codex') call.stop();
      else call.origin.textContent = nameOf(id);
    }
  }

  return { element, attach, update };
}

/**
 * @param {string} session
 * @param {{ releaseCall: () => void, takeMic: () => void, changed: () => void, sharedInput: () => MediaStream | undefined }} dock
 * @param {import('./overlays.js').Overlays} overlays
 */
function createVoice(session, { releaseCall, takeMic, sharedInput, changed }, overlays) {
  const button = control('Start voice mode', 'mic', 'icon-button composer-voice');
  const options = control('Voice and meeting options', 'sliders', 'icon-button head-voice-options');
  const reader = meetingReader(session, overlays);
  const setup = settings(session, { start, follow: reader.follow, archive: reader.archive }, overlays);
  const openNotes = action('Notes','Open meeting reader');
  openNotes.hidden=true;
  openNotes.onclick=reader.show;
  const snapshot = action('Snapshot','Attach screenshot');
  snapshot.hidden=true;
  /** @type {((image:File)=>void) | undefined} */
  let attach;
  const mute = control('Mute microphone', 'mic', 'voice-mute');
  const end = control('End voice mode', 'stop', 'voice-end');
  end.append('End');
  const play = h('button', { className: 'voice-play', text: 'Play audio', attrs: { type: 'button', hidden: '' } });
  const origin = h('a', { className: 'voice-origin', title: 'Return to the voice session', attrs: { href: sessionAddress(session) } });
  const status = h('span', { className: 'voice-status', attrs: { role: 'status' } });
  const deviceNames = h('span', { className: 'voice-devices', attrs: { hidden: '' } });
  const time = h('span', { className: 'voice-time' });
  const light = h('span', { className: 'voice-light' });
  const meter = h('span', { className: 'voice-meter', attrs: { role: 'meter', 'aria-label': 'Microphone level', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', hidden: '' } });
  /** @param {number} sample */
  function level(sample) {
    const value = Math.round(100 * Math.sqrt(Math.max(0, Math.min(1, sample))));
    meter.setAttribute('aria-valuenow', String(value));
    meter.style.setProperty('--level', value + '%');
  }
  const audio = h('audio', { attrs: { autoplay: '', playsinline: '', hidden: '' } });
  const caption = h('div', { className: 'voice-caption', attrs: { hidden: '' } });
  const panel = h('div', { className: 'voice-panel', attrs: { hidden: '' } }, [light, h('span', { className: 'voice-info' }, [origin, status, deviceNames]), meter, time, play, openNotes, snapshot, mute, end, audio, caption]);
  /** @type {AbortController | undefined} */
  let current;
  let micOnly=true;
  /** @type {(()=>void)|undefined} */
  let finishFromDock;
  /** @type {MediaStreamTrack | undefined} */
  let mic;
  /** @type {MediaStream | undefined} */
  let input;
  /** @type {ReturnType<typeof microphoneMeter> | undefined} */
  let samples;

  /** @returns {import('../model/herdr.js').VoiceState | undefined} */
  function state() {
    if (!current || !mic || mute.disabled) return undefined;
    return mic.enabled ? 'live' : 'muted';
  }

  function stop() {
    if (state() !== undefined) changed();
    current?.abort();
    finishFromDock=undefined;
    reader.ended();
    openNotes.hidden=true;
    snapshot.hidden=true;
    options.hidden=false;
    current = undefined;
    mic = undefined;
    input = undefined;
    samples = undefined;
    meter.hidden = true;
    level(0);
    caption.hidden = true;
    caption.replaceChildren();
    panel.hidden = true;
    button.hidden = false;
    play.hidden = true;
    audio.srcObject = null;
    time.textContent = '';
    releaseCall();
  }

  function showMute() {
    const muted = mic?.enabled === false;
    if (muted) level(0);
    const label = micOnly ? (muted ? 'Unmute microphone' : 'Mute microphone') : (muted?'Unmute all audio':'Mute all audio');
    mute.title = label;
    mute.setAttribute('aria-label', label);
    mute.replaceChildren(icon(muted ? 'micOff' : 'mic'));
    status.textContent = muted ? (micOnly?'Microphone muted':'Audio muted') : 'Voice connected';
    panel.dataset.state = muted ? 'muted' : 'live';
    changed();
  }

  function silence() {
    if (!mic?.enabled) return;
    mic.enabled = false;
    samples?.pause();
    showMute();
  }

  function speak() {
    if (!mic) return;
    takeMic();
    mic.enabled = true;
    samples?.resume();
    showMute();
  }

  /** @param {AbortSignal} signal */
  function connected(signal) {
    if (signal.aborted || !mute.disabled || !mic) return;
    mute.disabled = false;
    speak();
    if(micOnly)watchVoiceDevices(deviceNames, mic, audio, signal);
    const since = Date.now();
    const tick = () => {
      const seconds = Math.floor((Date.now() - since) / 1000);
      time.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    };
    tick();
    const clock = setInterval(tick, 1000);
    signal.addEventListener('abort', () => clearInterval(clock), { once: true });
  }

  /** @param {Choices} choices */
  function start(choices) {
    if(current || button.disabled)return;
    options.hidden=true;
    micOnly=choices.source==='mic';
    const controller = new AbortController();
    const signal = controller.signal;
    current = controller;
    panel.hidden = false;
    button.hidden = true;
    mute.hidden = false;
    mute.disabled = true;
    mute.replaceChildren(icon('mic'));
    end.title = 'End voice mode';
    end.setAttribute('aria-label', end.title);
    end.replaceChildren(icon('stop'), 'End');
    panel.dataset.state = 'starting';
    status.textContent = choices.source==='mic' && choices.screen==='off'?'Waiting for microphone…':'Waiting for sharing…';
    window.addEventListener('pagehide', stop);
    signal.addEventListener('abort', () => window.removeEventListener('pagehide', stop), { once: true });
    /** @param {string} message */
    const fail = (message) => {
      if (signal.aborted) return;
      stop();
      panel.hidden = false;
      panel.dataset.state = 'error';
      mute.hidden = true;
      status.textContent = message;
      end.title = 'Dismiss';
      end.setAttribute('aria-label', end.title);
      end.replaceChildren(icon('cross'));
    };
    void begin(choices,signal, fail).catch(error=>fail(error instanceof Error ? error.message : 'Could not connect voice. Check the browser and network.'));
  }

  /** @param {Choices} choices @param {AbortSignal} signal @param {(message: string) => void} fail */
  async function begin(choices,signal, fail) {
    const devices = window.navigator.mediaDevices;
    if (!devices?.getUserMedia) return fail('Voice needs HTTPS or localhost and a browser with WebRTC.');
    const captureLife = new AbortController();
    signal.addEventListener('abort',()=>captureLife.abort(),{once:true});
    const source=await captureVoice(choices,captureLife.signal,sharedInput,fail);
    if(signal.aborted)return;
    const {stream}=source;
    input=source.shareable?stream:undefined;
    const meeting=choices.mode==='meeting'||choices.mode==='document';
    if(meeting)reader.prepare();
    const video=source.shared && choices.screen!=='off' ? h('video',{attrs:{playsinline:'',muted:''}}) : undefined;
    if(video && source.shared){
      video.muted=true;
      video.srcObject=new MediaStream(source.shared.getVideoTracks());
      signal.addEventListener('abort',()=>{video.srcObject=null;},{once:true});
      await video.play();
      if(signal.aborted)return;
    }
    const capture=()=>{
      if(!video || !video.videoWidth || !video.videoHeight || captureLife.signal.aborted)return;
      const scale=Math.min(1,1500/video.videoWidth,1024/video.videoHeight);
      const canvas=h('canvas');
      canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
      canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
      const ctx=canvas.getContext('2d');
      if(!ctx)return;
      ctx.drawImage(video,0,0,canvas.width,canvas.height);
      return canvas;
    };
    mic = stream.getAudioTracks()[0];
    if (!mic) return fail('No microphone available.');
    // Never send audio until this connection has exclusive use of the microphone.
    mic.enabled = false;
    mic.addEventListener('ended', () => fail('Microphone disconnected.'));
    status.textContent = 'Connecting to Codex…';
    const timeout = setTimeout(() => fail('Voice connection timed out.'), 35_000);
    signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
    await connectVoice({
      session, stream, signal, fail,
      meeting:meeting ? {instructions:choices.instructions, trigger:choices.trigger, frames:choices.screen==='auto',documentMode:choices.mode==='document',profile:choices.profile,fast:choices.fast,...(choices.project?{project:choices.project}:{}),...(choices.prior?{prior:choices.prior}:{}),persist:choices.persist,journal:choices.journal} : undefined,
      update:reader.receive,
      frame:()=>{
        const data = capture()?.toDataURL('image/jpeg',0.8);
        if(data && data.length<=1600000)return data;
        reader.notice('No shared frame available. Check the shared surface.');
        return undefined;
      },
      caption: (speaker, text) => {
        caption.hidden = false;
        caption.replaceChildren(h('strong', { text: speaker === 'user' ? 'You' : 'Codex' }), '  ', text);
        caption.scrollTop = caption.scrollHeight;
      },
      reading: (sample) => {
        if (signal.aborted || !mic?.enabled) return;
        meter.hidden = false;
        level(sample);
      },
      connected: (meter,ask,finish) => {
        clearTimeout(timeout);
        samples = meter;
        connected(signal);
        if(meeting){
          openNotes.hidden=false;
          const finishMeeting=()=>{
            if (captureLife.signal.aborted) return;
            captureLife.abort();
            reader.show();
            changed();
            samples?.pause();
            mute.disabled=true;
            status.textContent='Finishing notes…';
            reader.receive({kind:'finishing'});
            finish();
          };
          finishFromDock=finishMeeting;
          reader.start({documentMode:choices.mode==='document',screen:Boolean(video),stop:finishMeeting,submit:ask});
        } else if(video){
          snapshot.hidden=false;
          snapshot.onclick=()=>{
            if(!attach)return;
            capture()?.toBlob(blob=>{
              if(blob && !signal.aborted)attach?.(new File([blob],'screen.jpg',{type:blob.type}));
            },'image/jpeg',0.85);
          };
        }
      },
      remote: (track) => {
        if (signal.aborted) return;
        if(choices.mode!=='spoken'){track.enabled=false;return;}
        audio.srcObject = new MediaStream([track]);
        void audio.play().catch(() => { if (!signal.aborted) play.hidden = false; });
      },
      ended: () => { if (!signal.aborted) stop(); },
    });
  }

  options.addEventListener('click',setup.open);
  button.addEventListener('click',()=>start({source:'mic',mode:'spoken',screen:'off',trigger:'manual',instructions:'',persist:false,journal:false,profile:'general',fast:false}));
  end.addEventListener('click', ()=>{(finishFromDock ?? stop)();});
  mute.addEventListener('click', () => {
    if (!mic) return;
    if (mic.enabled) silence();
    else speak();
  });
  play.addEventListener('click', () => {
    void audio.play().then(() => { play.hidden = true; }, () => { status.textContent = 'Audio playback blocked'; });
  });
  return {
    button, options, panel, origin, stop, mute: silence,
    /** @param {(image:File)=>void} add */
    onSnapshot(add){attach=add;},
    detach(){setup.dismiss();reader.dismiss();attach=undefined;},
    state, connected: () => state() !== undefined,
    copyInput: () => input?.clone(),
  };
}

/**
 * The voice socket carries the SDP handshake and owns the call lifetime. Audio goes over the peer connection.
 * @param {{ session: string, signal: AbortSignal, stream: MediaStream, fail: (message: string) => void,
 * meeting: (import('./meeting-analysis.js').Analysis & {instructions:string,trigger:string,frames:boolean,documentMode:boolean,persist:boolean,journal:boolean})|undefined, update:(message:unknown)=>void, frame:()=>string|undefined,
 * caption: (speaker: string, text: string) => void, reading: (sample: number) => void, connected: (meter: ReturnType<typeof microphoneMeter>,ask:(text:string,image:boolean)=>void,finish:()=>void) => void, ended: () => void, remote: (track: MediaStreamTrack) => void }} call
 */
async function connectVoice({ session, signal, stream, fail, caption, reading, connected, ended, remote, meeting, update, frame }) {
  const peer = new window.RTCPeerConnection();
  signal.addEventListener('abort', () => peer.close(), { once: true });
  // The peer can connect before Codex is listening. Keep the mic off until both are ready.
  const events = peer.createDataChannel('oai-events');
  let listening = false;
  let active = false;
  function activate() {
    if (signal.aborted || active || !listening || peer.connectionState !== 'connected') return;
    active = true;
    connected(microphoneMeter(peer, signal, reading),(text,image)=>{
      if(socket.readyState!==1 || signal.aborted)return;
      const jpg=image?frame():undefined;
      if(image && !jpg)return;
      socket.send(JSON.stringify({kind:'ask',text,image:jpg}));
    },()=>socket.send(JSON.stringify({kind:'finish'})));
  }
  events.addEventListener('message', (event) => {
    if (voiceMessage(event.data)?.type !== 'session.started') return;
    listening = true;
    activate();
  });
  for (const track of stream.getAudioTracks()) peer.addTrack(track, stream);
  peer.addEventListener('track', ({ track }) => remote(track));
  peer.addEventListener('connectionstatechange', () => {
    activate();
    if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') fail('Voice connection lost.');
  });
  await peer.setLocalDescription(await peer.createOffer());
  if (signal.aborted) return;
  const url = voiceUrl(session);
  if(meeting)url.searchParams.set('meeting','1');
  const socket = new window.WebSocket(url);
  signal.addEventListener('abort', () => socket.close(), { once: true });
  socket.addEventListener('open', () => {
    if (!signal.aborted) socket.send(JSON.stringify({ sdp: peer.localDescription?.sdp, meeting }));
  });
  socket.addEventListener('close', (event) => {
    if (event.code === 1000) ended();
    else fail(event.reason || 'The viewer could not open voice for this Codex session.');
  });
  let answered = false;
  socket.addEventListener('message', (event) => {
    if (signal.aborted) return;
    const message = voiceMessage(event.data);
    if (!message) return fail('Invalid voice response.');
    if (answered) {
      if(meeting && message.kind==='capture' && typeof message.id==='number') {
        socket.send(JSON.stringify({kind:'frame',id:message.id,image:frame()}));
        return;
      }
      if(meeting && message.kind)update(message);
      if (typeof message.caption === 'string' && typeof message.speaker === 'string') caption(message.speaker, message.caption);
      return;
    }
    const { sdp } = message;
    if (typeof sdp !== 'string') return fail('Codex did not return a voice connection.');
    answered = true;
    void peer.setRemoteDescription({ type: 'answer', sdp }).catch(() => fail('Could not negotiate voice audio.'));
  });
}

/** @param {unknown} data */
function voiceMessage(data) {
  if (typeof data !== 'string') return undefined;
  try {
    const message = JSON.parse(data);
    return isRecord(message) ? message : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The level meter is visual only. Keep the call itself running while its page is hidden or the mic is muted.
 * @param {RTCPeerConnection} peer
 * @param {AbortSignal} signal
 * @param {(sample: number) => void} reading
 */
function microphoneMeter(peer, signal, reading) {
  /** @type {{ stop: () => void } | undefined} */
  let poll;
  function pause() {
    poll?.stop();
    poll = undefined;
  }
  function resume() {
    if (signal.aborted || poll) return;
    const active = pollWhileShown(window, { first: 'now', everyMs: 160, ask: sample });
    poll = active;
    async function sample() {
      const stats = await peer.getStats().catch(() => undefined);
      if (poll !== active) return;
      if (!stats) return pause();
      stats.forEach((entry) => {
        if (isRecord(entry) && entry.type === 'media-source' && entry.kind === 'audio' && typeof entry.audioLevel === 'number') reading(entry.audioLevel);
      });
    }
  }
  signal.addEventListener('abort', pause, { once: true });
  return { pause, resume };
}
