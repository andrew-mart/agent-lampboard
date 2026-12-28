// @ts-check
// Whether to close one of herdr's tabs or workspaces, asked before it is closed: what runs in it stops.

/**
 * Has it closed once "yes" is pressed, once at a time; "no" leaves it. While herdr is at it a press elsewhere leaves the
 * question open: it is to tell when herdr did not, and can be asked again.
 * @param {object} asked
 * @param {import('./overlays.js').OpenOverlay} asked.within - what the question stands in
 * @param {HTMLButtonElement} asked.yes
 * @param {HTMLButtonElement} asked.no
 * @param {() => Promise<import('../model/herdr-commands.js').Done>} asked.close
 * @param {(outcome: import('../model/herdr-commands.js').NotDone<string>) => void} asked.onRefused - tells by the question that
 *   it is not known to be closed
 */
export function askToClose({ within, yes, no, close, onRefused }) {
  no.addEventListener('click', within.close);
  yes.addEventListener('click', () => {
    yes.disabled = true;
    void within.keepOpen(close()).then((outcome) => {
      if (outcome.ok) return within.close();
      // left meanwhile, there is no one to tell
      if (!within.isOpen()) return;
      yes.disabled = false;
      onRefused(outcome);
    });
  });
}
