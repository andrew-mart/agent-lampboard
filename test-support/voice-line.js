// A voice call with Codex as a browser holds it (public/view/voice.js), for jsdom has none of it: a microphone, given at
// once, and a line to Codex, who listens as soon as the page offers to talk. No sound goes over it.

const nothing = () => undefined;

/** Gives a page's window what a call takes. @param {import('jsdom').DOMWindow} window */
export function giveVoice(window) {
  const { EventTarget, Event, MessageEvent } = window;
  /** @param {EventTarget} target @param {unknown} told */
  const tell = (target, told) => void target.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(told) }));

  /** @returns {unknown} — what a microphone gives, each copy of it one more */
  const microphone = () => {
    const track = Object.assign(new EventTarget(), { label: 'Microphone', enabled: true, stop: nothing, getSettings: () => ({}) });
    return { getTracks: () => [track], getAudioTracks: () => [track], clone: microphone };
  };
  Object.defineProperty(window.navigator, 'mediaDevices', { value: Object.assign(new EventTarget(), { getUserMedia: async () => microphone() }) });

  /** The line the sound goes over: open once Codex has answered the page's offer. */
  class Line extends EventTarget {
    connectionState = 'new';
    localDescription = { sdp: 'offer' };
    fromCodex = new EventTarget();
    addTrack = nothing;
    close = nothing;
    createDataChannel = () => this.fromCodex;
    createOffer = async () => this.localDescription;
    setLocalDescription = async () => undefined;
    getStats = async () => new Map();
    async setRemoteDescription() {
      this.connectionState = 'connected';
      tell(this.fromCodex, { type: 'session.started' });
    }
  }
  /** Where the viewer passes the page's offer on, and Codex's answer to it back. */
  class Handshake extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send = () => tell(this, { sdp: 'answer' });
    close = nothing;
  }
  Object.assign(window, { RTCPeerConnection: Line, WebSocket: Handshake });
}
