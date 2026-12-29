// @ts-check
// A video in the side panel: the browser's own player, over the file as the viewer sends it — the parts that the player asks for,
// so a long one begins at once, and goes to any place in it.
import { h } from './dom.js';

const notShown = 'The video is not shown: the file is gone, the viewer is out of reach, or this browser does not play what is in the file.';

/**
 * The player; a video that does not load leaves a word instead.
 * @param {string} address — the file's, from the viewer
 * @param {number} startAt — the second it is to go on from
 * @returns {{ element: HTMLVideoElement, playedTo: () => number, dispose: () => void }} — playedTo: the second it is at;
 *   dispose: it is silent, and nothing of the file comes any more
 */
export function createVideoPlayer(address, startAt) {
  // an iPhone would otherwise take the whole screen for it
  const element = h('video', { className: 'panel-video', attrs: { src: address, controls: '', playsinline: '', preload: 'metadata' } });
  element.addEventListener('error', () => element.replaceWith(h('div', { className: 'panel-message', text: notShown })));
  // the browser goes there once it knows the video, and until then tells this for where it is
  element.currentTime = startAt;
  return {
    element,
    playedTo: () => element.currentTime,
    dispose() {
      // off the page alone, it plays on and keeps its connection: given nothing to load, it lets go of both
      element.removeAttribute('src');
      element.load();
    },
  };
}
