// @ts-check
// What the clipboard holds, pressed into the box — as Ctrl+V does, where there is no Ctrl+V: its words, and its pictures. It
// comes a moment later (clipboard.js) and has its place in the box from the press on. A clipboard the browser keeps from the
// page is told of, and the way past: the box itself takes a paste, words and pictures alike.
import { isRecord, text as textOf } from '../model/narrow.js';
import { tellViewer } from './ask-viewer.js';
import { readClipboard } from './clipboard.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @param {object} parts
 * @param {() => () => void} parts.holdPlace — called at the press: the prompt does not go without what is to come. The function given
 *   back is called once that is in the box, or does not come
 * @param {(words: string) => void} parts.onWords
 * @param {(pictures: readonly File[]) => void} parts.onPictures
 * @param {(why: string) => void} parts.onRefused
 */
export function createPasteButton({ holdPlace, onWords, onPictures, onRefused }) {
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
    const letGoOfPlace = holdPlace();
    void readClipboard()
      .then(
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
      )
      .finally(letGoOfPlace);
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
  const reading = typeof navigator.clipboard?.read === 'function' ? 'read' : 'readText';
  const clipboard = { refused: refused ?? String(error), message, reading, afterMs: Math.round(performance.now() - at), ...page };
  void tellViewer('/api/diagnostics', { clipboard }, { keepalive: true });
}
