// @ts-check
// Something of the page's that came to nothing, the viewer out of reach, tried again until it works: soon at first, then ever
// more seldom, for the viewer may be off for a night, the page left open behind other tabs. With a reason to think that it
// works now it is tried at once: the page comes into sight, its reader waiting, or the network is back.
//
// One thing alone is tried every few seconds for whoever looks at the page: its stream (feed-hub.js). Whatever else waits for
// the viewer hears from it that the viewer is back (ask-viewer.js: viewerBackEvent).

/** How long the first try waits, ms; each one after it twice as long, up to the longest. */
const firstWaitMs = 2000;
const longestWaitMs = 30_000;

/**
 * @param {() => void} attempt — what is tried; it says itself whether it came to nothing (later) or worked (stop)
 * @param {{ inSightMs?: number }} [how] - inSightMs: the longest wait with the page in sight, if that is to be shorter
 * @returns {{ later: () => void, now: () => void, stop: () => void }} — later: it came to nothing, and is tried again after
 *   a while; now: tried at once if it waits to be, for a reason of the caller's; stop: tried no more, it works or is not
 *   needed. After a reason, and after a stop, the waits start over
 */
export function createRetry(attempt, { inSightMs = longestWaitMs } = {}) {
  let waitMs = firstWaitMs;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const stopWaiting = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', now);
  };
  const stop = () => {
    stopWaiting();
    waitMs = firstWaitMs;
  };
  const now = () => {
    if (timer === undefined) return;
    stop();
    attempt();
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') now();
  };
  return {
    later() {
      if (timer !== undefined) return;
      const longest = document.visibilityState === 'visible' ? inSightMs : longestWaitMs;
      timer = setTimeout(() => {
        stopWaiting();
        attempt();
      }, Math.min(waitMs, longest));
      waitMs = Math.min(waitMs * 2, longestWaitMs);
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('online', now);
    },
    now,
    stop,
  };
}
