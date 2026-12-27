// @ts-check
// Whether to close one of herdr's tabs or workspaces, asked before it is closed: what runs in it stops.

/**
 * Has it closed once "yes" is pressed, once at a time; "no" leaves it. While herdr is at it a press elsewhere leaves the
 * question open: it is to tell when herdr did not, and can be asked again.
 * @param {object} asked
 * @param {HTMLElement} asked.within - what the question stands in, open over the page (overlays.js)
 * @param {HTMLButtonElement} asked.yes
 * @param {HTMLButtonElement} asked.no
 * @param {() => Promise<{ ok: boolean }>} asked.close
 * @param {() => void} asked.onClosed
 * @param {() => void} asked.onRefused - tells by the question that herdr did not close it
 * @param {import('./overlays.js').Overlays} overlays
 */
export function askToClose({ within, yes, no, close, onClosed, onRefused }, overlays) {
  no.addEventListener('click', () => overlays.close(within));
  yes.addEventListener('click', () => {
    yes.disabled = true;
    overlays.open(within, { closesOn: 'escape' });
    void close().then(({ ok }) => {
      if (ok) return onClosed();
      // left meanwhile, there is no one to tell
      if (!within.isConnected) return;
      yes.disabled = false;
      onRefused();
    });
  });
}
