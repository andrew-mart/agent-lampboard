// @ts-check
/** @typedef {{source:'mic'|'system'|'both',screen:'off'|'manual'|'auto'}} Capture */

/** @param {MediaStream} stream @param {AbortSignal} signal */
function own(stream, signal) {
  const close = () => stream.getTracks().forEach((track) => track.stop());
  if (signal.aborted) {
    close();
    signal.throwIfAborted();
  }
  signal.addEventListener('abort', close, { once: true });
  return stream;
}

/** @param {Capture} options @param {AbortSignal} signal @param {()=>MediaStream|undefined} clone @param {(error:string)=>void} fail */
export async function captureVoice(options, signal, clone, fail) {
  const devices = window.navigator.mediaDevices;
  const system = options.source !== 'mic';
  const display = system || options.screen !== 'off';
  if (display && !devices?.getDisplayMedia) throw new Error('Screen sharing is not available here. Start on a desktop browser.');
  // Ask for display capture inside the user gesture, before any other permission prompt.
  const choice = { video: true, audio: system, systemAudio: system ? 'include' : 'exclude', selfBrowserSurface: 'exclude' };
  const shared = display ? own(await devices.getDisplayMedia(choice), signal) : undefined;
  if (system && shared && !shared.getAudioTracks().length) {
    shared.getTracks().forEach((track) => track.stop());
    throw new Error('No computer sound. Pick a tab or full screen with Share audio enabled.');
  }
  const mic =
    options.source === 'system'
      ? undefined
      : own(clone() ?? (await devices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })), signal);
  const input = system ? shared : mic;
  if (!input) throw new Error('No audio source selected.');
  let stream = input;
  if (shared && mic && system) {
    // A clone inherits the previous call's mute. The mixed output controls this new call's mute.
    for (const track of mic.getAudioTracks()) track.enabled = true;
    const context = new window.AudioContext();
    signal.addEventListener(
      'abort',
      () => {
        context.close().catch(() => {});
      },
      { once: true },
    );
    const mixed = context.createMediaStreamDestination();
    for (const source of [mic, shared]) context.createMediaStreamSource(source).connect(mixed);
    stream = own(mixed.stream, signal);
    await context.resume();
  }
  for (const source of [shared, mic]) {
    for (const track of source?.getTracks() ?? [])
      track.addEventListener('ended', () => fail('Audio or sharing stopped.'), { once: true });
  }
  return { stream, shareable: !display, shared };
}
