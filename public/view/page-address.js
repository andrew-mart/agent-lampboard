// @ts-check
// Where the page goes within itself — another session, a terminal — by the hash of its address. In the iPhone's
// home-screen app it goes there in place, adding nothing to the history: there the swipe from the left edge is Back,
// and WebKit slides in a picture of the page left that it at times never takes away — the page frozen under it. With
// nothing to go back to there is no picture, and the swipe is the page's own (edge-swipe.js).
//
// Its reader may be writing as it goes, and the rest of their sentence would be a prompt of its own to another agent, or run in a
// shell. So what they asked for a while ago, a tab to open, an agent to quit, leads there only if they have gone on to nothing
// else since (willLead). And what they come to, a prompt's box or a terminal, takes the cursor once it can be written in only if
// they have written nothing by then (mayTakeCursor): not even words that went nowhere, the box not being there yet.
import { isField } from './dom.js';

/**
 * @typedef {ReturnType<typeof createPageAddress>} PageAddress
 * @typedef {(hash: string) => boolean} Lead — the page goes there if its reader waits for it still; whether it does
 */

/** Whether the page runs as an app from the home screen of an iPhone or iPad. */
export function isHomeScreenApp() {
  return 'standalone' in navigator && navigator.standalone === true;
}

/** Whether the page runs as an app, in a window of its own: from such a home screen, or installed by another browser. */
export function runsAsApp() {
  return isHomeScreenApp() || matchMedia('(display-mode: standalone)').matches;
}

/**
 * @param {object} parts
 * @param {Pick<Window, 'document' | 'location' | 'addEventListener'>} parts.page
 * @param {'kept' | 'replaced'} parts.history - whether going on adds a page to go back to, or replaces the one shown
 * @param {{ shown: () => string | undefined }} parts.drawers - which of them is slid in over the page
 */
export function createPageAddress({ page, history, drawers }) {
  const { document, location } = page;
  /** @param {string} hash */
  const go = (hash) => {
    if (history === 'replaced') location.replace(hash);
    else location.hash = hash;
  };

  /**
   * What the page's reader waits for: they have opened nothing since, and have written nothing but in the form they asked in.
   * @type {Set<{ form: Element | undefined }>}
   */
  const waits = new Set();
  /** Its reader goes on to something else. @param {Event} event */
  const goesOn = (event) => {
    for (const wait of waits) if (wait.form === undefined || !event.composedPath().includes(wait.form)) waits.delete(wait);
  };
  document.addEventListener('input', goesOn, true);
  // no field tells of what is typed for the program of a terminal, or where the field for it is not there yet
  document.addEventListener('keydown', (event) => {
    if (isLetter(event)) goesOn(event);
  }, true);

  /** @param {Element} [form] @returns {() => boolean} — whether the page's reader waits still, as from now */
  const startWait = (form) => {
    const wait = { form };
    waits.add(wait);
    const [cursorThen, drawerThen] = [document.activeElement, drawers.shown()];
    return () => {
      const [cursor, drawer] = [document.activeElement, drawers.shown()];
      // at another field they are about to write, and with a drawer slid in, to choose from it
      const isAtOtherField = cursor !== null && cursor !== cursorThen && isField(cursor) && form?.contains(cursor) !== true;
      const isDrawerNew = drawer !== undefined && drawer !== drawerThen;
      return waits.has(wait) && !isAtOtherField && !isDrawerNew;
    };
  };

  /** The address the page went to last by itself, until its reader has it go on. @type {string | undefined} */
  let byItself;
  let mayTakeCursor = startWait();
  page.addEventListener('hashchange', (event) => {
    if (location.hash === byItself) return;
    byItself = undefined;
    goesOn(event);
    mayTakeCursor = startWait();
  });

  return {
    /** Its reader has the page go there, by a press or a key. */
    go,
    /**
     * Its reader asks for something that the page is to go to once it is there. The word for it is taken as they ask, and leads
     * there as the answer comes, if they wait for it still.
     * @param {Element} [form] - what they ask in, if that closes with the answer: words written there meanwhile are none written
     *   elsewhere
     * @returns {Lead}
     */
    willLead(form) {
      const isWaiting = startWait(form);
      return (hash) => {
        const isGoing = isWaiting();
        if (isGoing) go(hash);
        return isGoing;
      };
    },
    /**
     * The page goes there by itself, whatever its reader does: it follows the active session, or a tab its session.
     * @param {string} hash
     * @param {{ withCursor: boolean }} how - whether the cursor may go along, into the box of the session there
     */
    goByItself(hash, { withCursor }) {
      byItself = hash;
      mayTakeCursor = withCursor ? startWait() : () => false;
      go(hash);
    },
    /** Whether what the page went to last, a prompt's box or a terminal, may take the cursor, now that it can be written in. */
    mayTakeCursor: () => mayTakeCursor(),
    /**
     * The links within the page — the session list's, herdr's — go as go does; one a click was already taken for is
     * left alone.
     * @param {Document} document
     */
    followLinksIn(document) {
      const view = document.defaultView;
      if (history === 'kept' || view === null) return;
      document.addEventListener('click', (event) => {
        const link = event.target instanceof view.Element ? event.target.closest('a[href^="#"]') : null;
        const hash = link?.getAttribute('href');
        if (event.defaultPrevented || hash === undefined || hash === null) return;
        event.preventDefault();
        go(hash);
      });
    },
  };
}

/** Whether a key is one words are written with, and not held with others for something else. @param {KeyboardEvent} event */
function isLetter({ key, ctrlKey, metaKey }) {
  return key.length === 1 && key !== ' ' && !ctrlKey && !metaKey;
}
