// @ts-check
// Pictures in the feed — screenshots attached to prompts, images in tool results — as thumbnails, and over the whole
// page when one is pressed; the pictures attached in the prompt box show over it too (attachment-picker.js).
import { h } from './dom.js';
import { icon } from './icons.js';

/** The pictures of the page that show larger at a press. */
const pressable = '.inline-image, .attachment img[src]';

/**
 * An image from the transcript; a link to the viewer's server loads only when it scrolls into view.
 * @param {import('../model/entry.js').Image} image
 * @returns {HTMLImageElement}
 */
export function inlineImage(image) {
  const element = h('img', { className: 'inline-image', attrs: { alt: '', loading: 'lazy', decoding: 'async' } });
  element.src = image.url;
  return element;
}

/**
 * Shows over the page a picture pressed in it, wherever it stands: the feed draws them deep in its messages.
 * @param {import('./overlays.js').Overlays} overlays
 */
export function showPicturesPressed(overlays) {
  document.addEventListener('click', ({ target }) => {
    if (target instanceof window.HTMLImageElement && target.matches(pressable)) showOverPage(target.src, overlays);
  });
}

/**
 * The picture over the whole page, fitted to the screen. A click on it shows it at its own size — scrolling when it is
 * larger — a click beside it, × or Esc close it.
 * @param {string} url
 * @param {import('./overlays.js').Overlays} overlays
 */
function showOverPage(url, overlays) {
  const picture = h('img', { className: 'image-viewer-picture', attrs: { alt: '' } });
  picture.src = url;
  const closing = h('button', { className: 'icon-button image-viewer-close', title: 'Close (Esc)', attrs: { type: 'button', 'aria-label': 'Close' } }, [icon('cross')]);
  const viewer = h('div', { className: 'image-viewer', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Picture' } }, [picture, closing]);
  viewer.addEventListener('click', (event) => {
    if (event.target === picture) viewer.classList.toggle('own-size');
    else overlays.close(viewer);
  });
  overlays.open(viewer);
  closing.focus();
}
