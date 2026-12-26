// @ts-check
// What is typed, saved as it goes: a second after the last key, and at once when it can wait no longer. So it is when the
// page is closed, which the browser asks its user about first, and when it goes out of sight: a phone's browser may end it
// there without a word.

/** How long after the last key. */
const saveAfterMs = 1000;

/**
 * @typedef {{ text: string, over: string }} Written — a text as typed, and the one it was typed over: as it was saved last, or
 *   came from elsewhere
 */

/**
 * @param {string} text — as it is before anything is typed
 * @param {(written: Written) => void} save
 */
export function saveAsTyped(text, save) {
  let latest = text;
  let saved = text;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const saveNow = () => {
    clearTimeout(timer);
    window.removeEventListener('beforeunload', askBeforeClosing);
    document.removeEventListener('visibilitychange', saveNow);
    if (latest === saved) return;
    const over = saved;
    saved = latest;
    save({ text: latest, over });
  };
  /** @param {Event} event */
  const askBeforeClosing = (event) => {
    if (latest !== saved) event.preventDefault();
    saveNow();
  };
  return {
    /** The text by now, saved or not yet. */
    now: () => latest,
    isSaved: () => latest === saved,
    /** @param {string} next — the whole text, one more key typed */
    typed(next) {
      latest = next;
      clearTimeout(timer);
      timer = setTimeout(saveNow, saveAfterMs);
      window.addEventListener('beforeunload', askBeforeClosing);
      document.addEventListener('visibilitychange', saveNow);
    },
    /** @param {string} next — the text as it came from elsewhere: there is nothing to save of it */
    cameAs(next) {
      latest = next;
      saved = next;
    },
    saveNow,
  };
}
