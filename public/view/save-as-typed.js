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
 * @param {() => string} now — the text as typed by now; as it is at first, there is nothing to save of it
 * @param {(written: Written) => void} save
 */
export function saveAsTyped(now, save) {
  let saved = now();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const isSaved = () => now() === saved;
  const saveNow = () => {
    clearTimeout(timer);
    window.removeEventListener('beforeunload', askBeforeClosing);
    document.removeEventListener('visibilitychange', saveNow);
    if (isSaved()) return;
    const over = saved;
    saved = now();
    save({ text: saved, over });
  };
  /** @param {Event} event */
  const askBeforeClosing = (event) => {
    if (!isSaved()) event.preventDefault();
    saveNow();
  };
  return {
    isSaved,
    /** One more key. */
    typed() {
      clearTimeout(timer);
      timer = setTimeout(saveNow, saveAfterMs);
      window.addEventListener('beforeunload', askBeforeClosing);
      document.addEventListener('visibilitychange', saveNow);
    },
    /** @param {string} text — it came so from elsewhere: there is nothing to save of it */
    cameAs(text) {
      saved = text;
    },
    saveNow,
  };
}
