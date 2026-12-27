// @ts-check
// What the clipboard holds, pressed into the box — as Ctrl+V does, where there is no Ctrl+V: its words, and its pictures.
// A clipboard the browser keeps from the page is told of, and the way past: Safari hands it over only once Paste is tapped
// in the bubble it shows by the button, a tap elsewhere refuses it; the box itself takes a paste, words and pictures alike.
import { isRecord, text as textOf } from '../model/narrow.js';
import { tellViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @param {{ onWords: (words: string) => void, onPictures: (pictures: readonly File[]) => void, onRefused: (why: string) => void }} parts
 */
export function createPasteButton({ onWords, onPictures, onRefused }) {
  const title = 'Paste from the clipboard';
  const element = h('button', { className: 'composer-paste', title, attrs: { type: 'button', 'aria-label': title } }, [icon('paste')]);
  /** When the page last came on screen — back from another app, the clipboard copied there. */
  let onScreenSince = performance.now();
  const onShown = () => {
    if (document.visibilityState === 'visible') onScreenSince = performance.now();
  };
  document.addEventListener('visibilitychange', onShown);
  let isLetGo = false;
  // pressing it leaves the box's selection where it is
  element.addEventListener('mousedown', (event) => event.preventDefault());
  element.addEventListener('click', () => {
    const pressed = pageAsPressed(onScreenSince);
    void readClipboard().then(
      ({ words, pictures }) => {
        // read once the box is gone from the page, the clipboard still holds it all
        if (isLetGo) return;
        if (words !== undefined) onWords(words);
        if (pictures.length > 0) onPictures(pictures);
        if (words === undefined && pictures.length === 0) onRefused('The clipboard holds nothing to paste.');
      },
      (error) => {
        onRefused('The browser kept the clipboard from the page — tap Paste if it asks, or paste in the box itself: hold a finger in it, or Ctrl+V.');
        tellClipboardRefused(error, pressed);
      },
    );
  });
  return {
    element,
    dispose() {
      isLetGo = true;
      document.removeEventListener('visibilitychange', onShown);
    },
  };
}

/**
 * What the clipboard holds, as the browser hands it to the page: its words, and the pictures in it — or its words
 * alone, where the browser hands over no more.
 * @returns {Promise<{ words: string | undefined, pictures: File[] }>} — refused where the browser keeps it from the page
 */
async function readClipboard() {
  const clipboard = navigator.clipboard;
  if (typeof clipboard.read !== 'function') return { words: await clipboard.readText(), pictures: [] };
  /** @type {File[]} */
  const pictures = [];
  /** @type {string | undefined} */
  let words;
  for (const item of await clipboard.read()) {
    const picture = item.types.find((type) => type.startsWith('image/'));
    if (picture !== undefined) pictures.push(new File([await item.getType(picture)], `pasted.${picture.slice('image/'.length)}`, { type: picture }));
    else if (words === undefined && item.types.includes('text/plain')) words = await (await item.getType('text/plain')).text();
  }
  return { words, pictures };
}

/**
 * The page as the paste button is pressed: whether the browser counts the press a user's, the page's focus, whether it
 * shows, whether it runs from the Home Screen, and how long since it loaded and since it came on screen.
 * @param {number} onScreenSince — when it came on screen last (performance.now)
 */
function pageAsPressed(onScreenSince) {
  const now = performance.now();
  const activation = 'userActivation' in navigator ? { active: navigator.userActivation.isActive, ever: navigator.userActivation.hasBeenActive } : undefined;
  const homeScreen = matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true);
  return {
    at: now,
    activation,
    focus: document.hasFocus(),
    visible: document.visibilityState,
    homeScreen,
    ageMs: Math.round(now),
    shownMs: Math.round(now - onScreenSince),
  };
}

/**
 * A clipboard the browser kept from the page, written down by the viewer (/api/diagnostics): what the browser said,
 * how long after the press — at once: no Paste bubble asked; later: the bubble shown and let go of — and the page as it
 * was pressed; never what the clipboard holds. Safari refuses it on some page loads and not on others, and only the
 * device sees why.
 * @param {unknown} error — the refusal
 * @param {ReturnType<typeof pageAsPressed>} pressed
 */
function tellClipboardRefused(error, pressed) {
  const { at, ...page } = pressed;
  const refused = isRecord(error) ? textOf(error.name) : undefined;
  const message = isRecord(error) ? textOf(error.message) : undefined;
  const reading = typeof navigator.clipboard.read === 'function' ? 'read' : 'readText';
  const clipboard = { refused: refused ?? String(error), message, reading, afterMs: Math.round(performance.now() - at), ...page };
  void tellViewer('/api/diagnostics', { clipboard }, { keepalive: true });
}
