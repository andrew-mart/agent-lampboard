// @ts-check
// Polls of the viewer: each asks again only a while after its last answer came — on a slow link an answer can take
// longer than the poll's interval, and asks sent on a clock would pile up on the link, each slowing the others — and not
// while the page is out of sight: a phone's app put away, a tab behind others. In sight again, it asks at once.

/**
 * @typedef {{ document: { visibilityState: DocumentVisibilityState, addEventListener: (type: 'visibilitychange', listener: () => void) => void, removeEventListener: (type: 'visibilitychange', listener: () => void) => void }, setTimeout: (run: () => void, ms: number) => number, clearTimeout: (id: number) => void }} PollingPage
 */

/**
 * Asks while the page is in sight, everyMs after each answer; stopped, asks no more.
 * @param {PollingPage} page
 * @param {{ ask: () => Promise<void>, everyMs: number, first: 'now' | 'after-a-while' }} poll — ask: one that fails is
 *   told on the console, and the poll goes on; first: the first ask at once, or everyMs after the poll starts — its
 *   first answer asked for by the page itself
 * @returns {{ poke: (once?: () => Promise<void>) => void, stop: () => void }} — poke: ask now, or once after the
 *   outstanding request. A request specific to this notice replaces earlier notices and never runs on a timer.
 */
export function pollWhileShown(page, { ask, everyMs, first }) {
  let asking = false;
  let stopped = false;
  /** @type {(() => Promise<void>) | undefined} */
  let pending;
  /** @type {number | undefined} */
  let timer;
  const answered = () => {
    asking = false;
    if (stopped) return;
    if (pending) {
      const next = pending;
      pending = undefined;
      run(next);
    } else timer = page.setTimeout(run, everyMs);
  };
  function run(request = ask) {
    timer = undefined;
    if (stopped || asking || page.document.visibilityState === 'hidden') return;
    asking = true;
    request().then(answered, (error) => {
      console.error(error);
      answered();
    });
  }
  const onVisibility = () => {
    if (page.document.visibilityState !== 'visible') return;
    if (asking) {
      if (pending) pending = ask;
      return;
    }
    if (timer !== undefined) page.clearTimeout(timer);
    run();
  };
  page.document.addEventListener('visibilitychange', onVisibility);
  if (first === 'now') run();
  else timer = page.setTimeout(run, everyMs);
  return {
    poke(once = ask) {
      if (asking) {
        pending = once;
        return;
      }
      if (timer !== undefined) page.clearTimeout(timer);
      run(once);
    },
    stop() {
      stopped = true;
      if (timer !== undefined) page.clearTimeout(timer);
      page.document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
