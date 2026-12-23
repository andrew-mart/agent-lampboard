// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { captureVoice } from '../public/view/voice-input.js';

const { window } = new JSDOM('<!doctype html><body></body>');
Object.assign(globalThis, { window, document: window.document });

/** @param {string} label */
function track(label) {
  return Object.assign(new window.EventTarget(), {
    label,
    enabled: true,
    stopped: false,
    stop() {
      this.stopped = true;
    },
  });
}

/** @param {boolean} withSound */
function equipment(withSound) {
  const mic = track('mic');
  const pc = track('pc');
  const screen = track('screen');
  const mixed = track('mix');
  const sources = /** @type {string[]} */ ([]);
  const devices = {
    async getUserMedia() {
      return { getTracks: () => [mic], getAudioTracks: () => [mic] };
    },
    async getDisplayMedia() {
      return {
        getTracks: () => (withSound ? [pc, screen] : [screen]),
        getAudioTracks: () => (withSound ? [pc] : []),
        getVideoTracks: () => [screen],
      };
    },
  };
  Object.defineProperty(window.navigator, 'mediaDevices', { value: devices, configurable: true });
  class Audio {
    createMediaStreamDestination() {
      return { stream: { getAudioTracks: () => [mixed], getTracks: () => [mixed] } };
    }
    createMediaStreamSource(/** @type {{getAudioTracks:()=>Array<{label:string}>}} */ stream) {
      return { connect: () => sources.push(stream.getAudioTracks()[0]?.label ?? '') };
    }
    async close() {}
    async resume() {}
  }
  Object.assign(window, { AudioContext: Audio });
  return { mic, pc, screen, mixed, sources };
}

test('Microphone and system sound reach one outgoing track; ending releases every device', async () => {
  const rig = equipment(true);
  const controller = new AbortController();
  const result = await captureVoice(
    { source: 'both', screen: 'off' },
    controller.signal,
    () => undefined,
    () => {},
  );
  assert.deepEqual(rig.sources.sort(), ['mic', 'pc']);
  assert.equal(result.stream.getAudioTracks()[0]?.label, 'mix');
  assert.equal(result.shareable, false);
  controller.abort();
  assert.ok([rig.mic, rig.pc, rig.screen, rig.mixed].every((t) => t.stopped));
});

test('Missing shared audio never silently turns a call into a microphone-only one', async () => {
  const rig = equipment(false);
  const controller = new AbortController();
  await assert.rejects(
    captureVoice(
      { source: 'both', screen: 'off' },
      controller.signal,
      () => undefined,
      () => {},
    ),
    /share audio/i,
  );
  assert.equal(rig.screen.stopped, true);
});

test('Starting mixed capture with a clone of a muted microphone still includes local speech', async () => {
  const rig = equipment(true);
  const controller = new AbortController();
  const stream = await window.navigator.mediaDevices.getUserMedia({ audio: true });
  rig.mic.enabled = false;
  await captureVoice(
    { source: 'both', screen: 'off' },
    controller.signal,
    () => stream,
    () => {},
  );
  assert.equal(rig.mic.enabled, true);
  controller.abort();
});
