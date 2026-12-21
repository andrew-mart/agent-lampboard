// @ts-check
// The microphone and playback device belong to the page, including when the terminal runs on another computer.
import { agentOfSession } from '../model/herdr.js';
import { isRecord } from '../model/narrow.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { pollWhileShown } from './polling.js';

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
 * @param {(session: string) => string} [nameOf]
 * @param {() => void} [onChange] - refresh the tab lamps when a call changes
 */
export function createVoiceDock(nameOf = (id) => 'Codex · ' + id.slice(0, 8), onChange = () => {}) {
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
      onChange();
    });
  }

  /**
   * @param {import('../model/herdr.js').HerdrLayout} layout
   * @returns {import('../model/herdr.js').HerdrLayout}
   */
  function withLamps(layout) {
    if (![...calls.values()].some((call) => call.connected())) return layout;
    /** @param {import('../model/herdr.js').HerdrPane} pane */
    const mark = (pane) => {
      const voice = pane.session === undefined ? undefined : calls.get(pane.session)?.state();
      return voice === undefined ? pane : { ...pane, voice };
    };
    return { ...layout, workspaces: layout.workspaces.map((workspace) => ({
      ...workspace, tabs: workspace.tabs.map((tab) => ({ ...tab, panes: tab.panes.map(mark) })),
    })) };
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
      voice = createVoice(session, { releaseCall: () => release(session), takeMic: () => silenceOthers(session), sharedInput, changed });
      calls.set(session, voice);
      element.append(voice.panel);
    }
    voice.origin.textContent = nameOf(session);
    voice.panel.classList.add('here');
    const call = voice;
    return {
      button: call.button,
      stop: call.stop,
      detach() {
        shown = undefined;
        call.panel.classList.remove('here');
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

  return { element, attach, update, withLamps };
}

/**
 * @param {string} session
 * @param {{ releaseCall: () => void, takeMic: () => void, changed: () => void, sharedInput: () => MediaStream | undefined }} dock
 */
function createVoice(session, { releaseCall, takeMic, sharedInput, changed }) {
  const button = control('Start voice mode', 'mic', 'icon-button composer-voice');
  const mute = control('Mute microphone', 'mic', 'voice-mute');
  const end = control('End voice mode', 'stop', 'voice-end');
  end.append('End');
  const play = h('button', { className: 'voice-play', text: 'Play audio', attrs: { type: 'button', hidden: '' } });
  const origin = h('a', { className: 'voice-origin', title: 'Return to the voice session', attrs: { href: '#/' + session } });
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
  const panel = h('div', { className: 'voice-panel', attrs: { hidden: '' } }, [light, h('span', { className: 'voice-info' }, [origin, status, deviceNames]), meter, time, play, mute, end, audio, caption]);
  /** @type {AbortController | undefined} */
  let current;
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
    const label = muted ? 'Unmute microphone' : 'Mute microphone';
    mute.title = label;
    mute.setAttribute('aria-label', label);
    mute.replaceChildren(icon(muted ? 'micOff' : 'mic'));
    status.textContent = muted ? 'Microphone muted' : 'Voice connected';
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
    watchVoiceDevices(deviceNames, mic, audio, signal);
    const since = Date.now();
    const tick = () => {
      const seconds = Math.floor((Date.now() - since) / 1000);
      time.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    };
    tick();
    const clock = setInterval(tick, 1000);
    signal.addEventListener('abort', () => clearInterval(clock), { once: true });
  }

  function start() {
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
    status.textContent = 'Waiting for microphone…';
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
    void begin(signal, fail).catch(() => fail('Could not connect voice. Check the browser and network.'));
  }

  /** @param {AbortSignal} signal @param {(message: string) => void} fail */
  async function begin(signal, fail) {
    const devices = window.navigator.mediaDevices;
    if (!devices?.getUserMedia) return fail('Voice needs HTTPS or localhost and a browser with WebRTC.');
    const stream = sharedInput() ?? await devices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch((error) => {
      fail(error?.name === 'NotAllowedError' ? 'Allow microphone access in your browser to use voice.' : 'No microphone available. Check the input device.');
    });
    if (!stream) return;
    const release = () => stream.getTracks().forEach((track) => track.stop());
    if (signal.aborted) return release();
    signal.addEventListener('abort', release, { once: true });
    input = stream;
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
      connected: (meter) => { clearTimeout(timeout); samples = meter; connected(signal); },
      remote: (track) => {
        if (signal.aborted) return;
        audio.srcObject = new MediaStream([track]);
        void audio.play().catch(() => { if (!signal.aborted) play.hidden = false; });
      },
      ended: () => { if (!signal.aborted) stop(); },
    });
  }

  button.addEventListener('click', start);
  end.addEventListener('click', stop);
  mute.addEventListener('click', () => {
    if (!mic) return;
    if (mic.enabled) silence();
    else speak();
  });
  play.addEventListener('click', () => {
    void audio.play().then(() => { play.hidden = true; }, () => { status.textContent = 'Audio playback blocked'; });
  });
  return {
    button, panel, origin, stop, mute: silence,
    state, connected: () => state() !== undefined,
    copyInput: () => input?.clone(),
  };
}

/**
 * The voice socket carries the SDP handshake and owns the call lifetime. Audio goes over the peer connection.
 * @param {{ session: string, signal: AbortSignal, stream: MediaStream, fail: (message: string) => void,
 * caption: (speaker: string, text: string) => void, reading: (sample: number) => void, connected: (meter: ReturnType<typeof microphoneMeter>) => void, ended: () => void, remote: (track: MediaStreamTrack) => void }} call
 */
async function connectVoice({ session, signal, stream, fail, caption, reading, connected, ended, remote }) {
  const peer = new window.RTCPeerConnection();
  signal.addEventListener('abort', () => peer.close(), { once: true });
  // The peer can connect before Codex is listening. Keep the mic off until both are ready.
  const events = peer.createDataChannel('oai-events');
  let listening = false;
  let active = false;
  function activate() {
    if (signal.aborted || active || !listening || peer.connectionState !== 'connected') return;
    active = true;
    connected(microphoneMeter(peer, signal, reading));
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
  const url = new URL('/api/voice', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('session', session);
  const socket = new window.WebSocket(url);
  signal.addEventListener('abort', () => socket.close(), { once: true });
  socket.addEventListener('open', () => {
    if (!signal.aborted) socket.send(JSON.stringify({ sdp: peer.localDescription?.sdp }));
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
  /** @type {ReturnType<typeof pollWhileShown> | undefined} */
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
